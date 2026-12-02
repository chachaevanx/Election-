const express = require("express");
const { Pool } = require("pg");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;

// ==========================================
// 1. CORS CONFIGURATION
// ==========================================

const allowedOrigins = [
  "https://chachaevanx.github.io"
];

app.use((req, res, next) => {
  const origin = req.headers.origin;

  if (allowedOrigins.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader(
      "Access-Control-Allow-Methods",
      "GET, POST, OPTIONS"
    );
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, x-admin-password"
    );
  }

  if (req.method === "OPTIONS") {
    return res.sendStatus(204);
  }

  next();
});

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

// ==========================================
// 2. DATABASE CONNECTION
// ==========================================

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL
    ? { rejectUnauthorized: false }
    : false
});

// ==========================================
// 3. DATABASE INITIALISATION
// ==========================================

async function initialiseDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS candidates (
      id INTEGER PRIMARY KEY,
      name VARCHAR(150) NOT NULL
    );

    CREATE TABLE IF NOT EXISTS voters (
      id SERIAL PRIMARY KEY,
      full_name VARCHAR(150) NOT NULL,
      admission_number VARCHAR(80) UNIQUE NOT NULL,
      registered_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS votes (
      id SERIAL PRIMARY KEY,
      admission_number VARCHAR(80) UNIQUE NOT NULL,
      candidate_id INTEGER REFERENCES candidates(id),
      voted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS election_settings (
      id INTEGER PRIMARY KEY,
      is_open BOOLEAN DEFAULT FALSE,
      results_published BOOLEAN DEFAULT FALSE
    );
  `);

  await pool.query(`
    INSERT INTO candidates (id, name)
    VALUES
      (1, 'Maina John Kamau'),
      (2, 'Vincent Kimeu'),
      (3, 'Brian Odhiambo')
    ON CONFLICT (id) DO NOTHING;
  `);

  await pool.query(`
    INSERT INTO election_settings
      (id, is_open, results_published)
    VALUES (1, FALSE, FALSE)
    ON CONFLICT (id) DO NOTHING;
  `);

  console.log("Database initialised.");
}

// ==========================================
// 4. ADMINISTRATOR AUTHENTICATION
// ==========================================

function adminOnly(req, res, next) {
  if (!ADMIN_PASSWORD) {
    return res.status(500).json({
      message: "Administrator password is not configured."
    });
  }

  if (req.headers["x-admin-password"] !== ADMIN_PASSWORD) {
    return res.status(401).json({
      message: "Incorrect administrator password."
    });
  }

  next();
}

// ==========================================
// 5. HEALTH CHECK
// ==========================================

app.get("/api/health", async (req, res) => {
  try {
    await pool.query("SELECT 1");

    res.json({
      status: "online",
      database: "connected",
      service: "Class Election System"
    });

  } catch (error) {
    console.error("Health check error:", error);

    res.status(500).json({
      status: "offline",
      database: "disconnected"
    });
  }
});

// ==========================================
// 6. ELECTION STATUS
// ==========================================

app.get("/api/status", async (req, res) => {
  try {
    const result = await pool.query(
      "SELECT is_open FROM election_settings WHERE id = 1"
    );

    if (result.rowCount === 0) {
      return res.status(500).json({
        message: "Election settings not found."
      });
    }

    res.json({
      isOpen: result.rows[0].is_open
    });

  } catch (error) {
    console.error("Status error:", error);

    res.status(500).json({
      message: "Unable to get election status."
    });
  }
});

// ==========================================
// 7. STUDENT REGISTRATION
// ==========================================

app.post("/api/register", async (req, res) => {
  const fullName = String(req.body.fullName || "").trim();

  const admissionNumber = String(
    req.body.admissionNumber || ""
  ).trim().toUpperCase();

  if (!fullName || !admissionNumber) {
    return res.status(400).json({
      message: "Full name and admission number are required."
    });
  }

  if (fullName.length > 150 || admissionNumber.length > 80) {
    return res.status(400).json({
      message: "Submitted information is too long."
    });
  }

  let client;

  try {
    client = await pool.connect();

    await client.query("BEGIN");

    await client.query(
      "SELECT pg_advisory_xact_lock(567890)"
    );

    const existing = await client.query(
      "SELECT id FROM voters WHERE admission_number = $1",
      [admissionNumber]
    );

    if (existing.rowCount > 0) {
      await client.query("ROLLBACK");

      return res.status(409).json({
        message: "This admission number is already registered."
      });
    }

    const count = await client.query(
      "SELECT COUNT(*) FROM voters"
    );

    if (Number(count.rows[0].count) >= 56) {
      await client.query("ROLLBACK");

      return res.status(403).json({
        message: "Registration limit of 56 students has been reached."
      });
    }

    await client.query(
      `INSERT INTO voters (full_name, admission_number)
       VALUES ($1, $2)`,
      [fullName, admissionNumber]
    );

    await client.query("COMMIT");

    res.status(201).json({
      message: "Registration successful."
    });

  } catch (error) {
    if (client) {
      await client.query("ROLLBACK").catch(() => {});
    }

    console.error("Registration error:", error);

    res.status(500).json({
      message: "Registration failed."
    });

  } finally {
    if (client) client.release();
  }
});

// ==========================================
// 8. STUDENT VOTING
// ==========================================

app.post("/api/vote", async (req, res) => {
  const admissionNumber = String(
    req.body.admissionNumber || ""
  ).trim().toUpperCase();

  const candidateId = Number(req.body.candidateId);

  if (!admissionNumber || ![1, 2, 3].includes(candidateId)) {
    return res.status(400).json({
      message: "Provide a valid admission number and candidate."
    });
  }

  let client;

  try {
    client = await pool.connect();

    await client.query("BEGIN");

    const status = await client.query(
      `SELECT is_open
       FROM election_settings
       WHERE id = 1
       FOR UPDATE`
    );

    if (status.rowCount === 0 || !status.rows[0].is_open) {
      await client.query("ROLLBACK");

      return res.status(403).json({
        message: "Voting is currently closed."
      });
    }

    const voter = await client.query(
      "SELECT id FROM voters WHERE admission_number = $1",
      [admissionNumber]
    );

    if (voter.rowCount === 0) {
      await client.query("ROLLBACK");

      return res.status(404).json({
        message: "Please register before voting."
      });
    }

    const existingVote = await client.query(
      "SELECT id FROM votes WHERE admission_number = $1",
      [admissionNumber]
    );

    if (existingVote.rowCount > 0) {
      await client.query("ROLLBACK");

      return res.status(409).json({
        message: "You have already voted."
      });
    }

    await client.query(
      `INSERT INTO votes (admission_number, candidate_id)
       VALUES ($1, $2)`,
      [admissionNumber, candidateId]
    );

    await client.query("COMMIT");

    res.json({
      message: "Your vote has been submitted successfully."
    });

  } catch (error) {
    if (client) {
      await client.query("ROLLBACK").catch(() => {});
    }

    console.error("Voting error:", error);

    res.status(500).json({
      message: "Unable to submit your vote."
    });

  } finally {
    if (client) client.release();
  }
});

// ==========================================
// 9. ELECTION RESULTS
// ==========================================

app.get("/api/results", async (req, res) => {
  try {
    const settings = await pool.query(
      `SELECT results_published
       FROM election_settings
       WHERE id = 1`
    );

    if (
      settings.rowCount === 0 ||
      !settings.rows[0].results_published
    ) {
      return res.json({
        published: false,
        results: [],
        totalVotes: 0
      });
    }

    const result = await pool.query(`
      SELECT
        c.id,
        c.name,
        COUNT(v.id)::INTEGER AS votes
      FROM candidates c
      LEFT JOIN votes v ON c.id = v.candidate_id
      GROUP BY c.id, c.name
      ORDER BY c.id
    `);

    const total = await pool.query(
      "SELECT COUNT(*) FROM votes"
    );

    res.json({
      published: true,
      totalVotes: Number(total.rows[0].count),
      results: result.rows
    });

  } catch (error) {
    console.error("Results error:", error);

    res.status(500).json({
      message: "Unable to load results."
    });
  }
});

// ==========================================
// 10. ADMIN: OPEN VOTING
// ==========================================

app.post("/api/admin/open", adminOnly, async (req, res) => {
  try {
    await pool.query(
      "UPDATE election_settings SET is_open = TRUE WHERE id = 1"
    );

    res.json({
      message: "Voting is now open."
    });

  } catch (error) {
    console.error(error);

    res.status(500).json({
      message: "Unable to open voting."
    });
  }
});

// ==========================================
// 11. ADMIN: CLOSE VOTING
// ==========================================

app.post("/api/admin/close", adminOnly, async (req, res) => {
  try {
    await pool.query(
      "UPDATE election_settings SET is_open = FALSE WHERE id = 1"
    );

    res.json({
      message: "Voting is now closed."
    });

  } catch (error) {
    console.error(error);

    res.status(500).json({
      message: "Unable to close voting."
    });
  }
});

// ==========================================
// 12. ADMIN: PUBLISH RESULTS
// ==========================================

app.post("/api/admin/publish", adminOnly, async (req, res) => {
  try {
    await pool.query(
      "UPDATE election_settings SET results_published = TRUE WHERE id = 1"
    );

    res.json({
      message: "Election results have been published."
    });

  } catch (error) {
    console.error(error);

    res.status(500).json({
      message: "Unable to publish results."
    });
  }
});

// ==========================================
// 13. ADMIN: HIDE RESULTS
// ==========================================

app.post("/api/admin/hide-results", adminOnly, async (req, res) => {
  try {
    await pool.query(
      "UPDATE election_settings SET results_published = FALSE WHERE id = 1"
    );

    res.json({
      message: "Election results are now hidden."
    });

  } catch (error) {
    console.error(error);

    res.status(500).json({
      message: "Unable to hide results."
    });
  }
});

// ==========================================
// 14. ADMIN: VIEW REGISTERED VOTERS
// ==========================================

app.get("/api/admin/voters", adminOnly, async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        v.full_name,
        v.admission_number,
        v.registered_at,
        CASE
          WHEN votes.id IS NULL THEN FALSE
          ELSE TRUE
        END AS has_voted
      FROM voters v
      LEFT JOIN votes
        ON votes.admission_number = v.admission_number
      ORDER BY v.registered_at
    `);

    res.json({
      registered: result.rowCount,
      maximum: 56,
      voters: result.rows
    });

  } catch (error) {
    console.error("Voter list error:", error);

    res.status(500).json({
      message: "Unable to load registered voters."
    });
  }
});

// ==========================================
// 15. ADMIN: EXPORT VOTERS AS CSV
// ==========================================

app.get("/api/admin/voters.csv", adminOnly, async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT full_name, admission_number, registered_at
      FROM voters
      ORDER BY registered_at
    `);

    const csv = [
      "Full Name,Admission Number,Registration Date",

      ...result.rows.map(row =>
        [
          row.full_name,
          row.admission_number,
          row.registered_at.toISOString()
        ]
          .map(value =>
            `"${String(value).replace(/"/g, '""')}"`
          )
          .join(",")
      )

    ].join("\n");

    res.setHeader("Content-Type", "text/csv");

    res.setHeader(
      "Content-Disposition",
      "attachment; filename=class-election-voters.csv"
    );

    res.send(csv);

  } catch (error) {
    console.error("CSV export error:", error);

    res.status(500).json({
      message: "Unable to export voter list."
    });
  }
});

// ==========================================
// 16. START SERVER
// ==========================================

async function startServer() {
  try {
    await initialiseDatabase();

    app.listen(PORT, () => {
      console.log(
        `Election server running on port ${PORT}`
      );
    });

  } catch (error) {
    console.error("Server startup failed:", error);

    process.exit(1);
  }
}

startServer();
  
