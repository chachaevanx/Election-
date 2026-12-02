-- EGERTON UNIVERSITY CLASS ELECTION DATABASE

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

-- ADD THE THREE CANDIDATES

INSERT INTO candidates (id, name)
VALUES
    (1, 'Maina John Kamau'),
    (2, 'Vincent Kimeu'),
    (3, 'Brian Odhiambo')
ON CONFLICT (id) DO NOTHING;

-- CREATE DEFAULT ELECTION SETTINGS

INSERT INTO election_settings (
    id,
    is_open,
    results_published
)
VALUES (
    1,
    FALSE,
    FALSE
)
ON CONFLICT (id) DO NOTHING;
