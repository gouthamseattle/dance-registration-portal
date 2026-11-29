/**
 * Database Initialization and Schema Management
 */

const DatabaseConfig = require('../database-config');

/**
 * Initialize database connection and ensure schema is up to date
 * @param {DatabaseConfig} dbConfig - Database configuration instance
 * @returns {Promise<object>} - Connected database instance
 */
async function initializeDatabase(dbConfig) {
    const maxRetries = 5;
    const retryDelay = 3000; // 3 seconds between retries
    
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
        try {
            const db = await dbConfig.connect();
            console.log(`✅ Database initialized successfully (attempt ${attempt}/${maxRetries})`);

            // Postgres: create base tables first (idempotent), so the column/table
            // updates in ensureSchema work on a brand-new database (staging, CI).
            if (dbConfig.isProduction) {
                try {
                    const { migrateToPostgres } = require('../scripts/migrate-to-postgres');
                    await migrateToPostgres();
                } catch (err) {
                    console.error('❌ Base table setup failed (continuing):', err.message);
                }
            }

            // Ensure all schema updates are applied
            await ensureSchema(dbConfig);
            
            return db;
        } catch (error) {
            console.error(`❌ Database initialization attempt ${attempt}/${maxRetries} failed:`, error.message);
            if (attempt < maxRetries) {
                console.log(`🔄 Retrying in ${retryDelay / 1000}s...`);
                await new Promise(r => setTimeout(r, retryDelay));
            } else {
                console.error('❌ All database connection attempts failed. Exiting.');
                process.exit(1);
            }
        }
    }
}

/**
 * Ensure all database schema updates are applied
 * @param {DatabaseConfig} dbConfig - Database configuration instance
 */
async function ensureSchema(dbConfig) {
    try {
        // Ensure practice_date column exists on course_slots
        await ensurePracticeDateColumn(dbConfig);
        
        // Ensure waitlist table exists
        await ensureWaitlistTable(dbConfig);
        
        // Ensure payment_method column exists on registrations
        await ensurePaymentMethodColumn(dbConfig);
        
        // Ensure cancellation audit columns exist on registrations
        await ensureCancellationColumns(dbConfig);
        
        // Ensure waitlist-related columns exist on registrations
        await ensureWaitlistRegistrationColumns(dbConfig);
        
        // Ensure choreography columns exist on courses
        await ensureChoreographyColumns(dbConfig);
        
        // Class fields: list of dates, instructor; registration: dates picked
        await ensureClassFieldColumns(dbConfig);
        await ensureComboTables(dbConfig);
        await ensureSessionTable(dbConfig);
        await ensureTeamTable(dbConfig);
        await ensureAttendanceTables(dbConfig);
        await ensureSeasonTables(dbConfig);

        // Ensure student profile and access control columns exist
        await ensureStudentProfileColumns(dbConfig);
        
        console.log('✅ Schema updates completed');
    } catch (error) {
        console.error('❌ Schema update failed:', error);
        throw error;
    }
}

async function ensurePracticeDateColumn(dbConfig) {
    try {
        if (dbConfig.isProduction) {
            await dbConfig.run('ALTER TABLE course_slots ADD COLUMN IF NOT EXISTS practice_date DATE');
        } else {
            await dbConfig.run('ALTER TABLE course_slots ADD COLUMN practice_date TEXT').catch(() => {});
        }
        console.log('✅ Ensured course_slots.practice_date column exists');
    } catch (e) {
        console.log('ℹ️ practice_date column check skipped:', e.message || e);
    }
}


async function ensureWaitlistTable(dbConfig) {
    try {
        if (dbConfig.isProduction) {
            await dbConfig.run(`
                CREATE TABLE IF NOT EXISTS waitlist (
                    id SERIAL PRIMARY KEY,
                    student_id INTEGER NOT NULL,
                    course_id INTEGER NOT NULL,
                    waitlist_position INTEGER NOT NULL,
                    notification_sent BOOLEAN DEFAULT FALSE,
                    notification_sent_at TIMESTAMP NULL,
                    notification_expires_at TIMESTAMP NULL,
                    payment_link_token VARCHAR(255) NULL,
                    status VARCHAR(20) DEFAULT 'active',
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    FOREIGN KEY (student_id) REFERENCES students(id),
                    FOREIGN KEY (course_id) REFERENCES courses(id)
                )
            `);
            await dbConfig.run(`
                CREATE UNIQUE INDEX IF NOT EXISTS waitlist_unique_student_course
                ON waitlist(student_id, course_id)
            `);
        } else {
            await dbConfig.run(`
                CREATE TABLE IF NOT EXISTS waitlist (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    student_id INTEGER NOT NULL,
                    course_id INTEGER NOT NULL,
                    waitlist_position INTEGER NOT NULL,
                    notification_sent INTEGER DEFAULT 0,
                    notification_sent_at TEXT NULL,
                    notification_expires_at TEXT NULL,
                    payment_link_token TEXT NULL,
                    status TEXT DEFAULT 'active',
                    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
                )
            `);
            await dbConfig.run(`
                CREATE UNIQUE INDEX IF NOT EXISTS waitlist_unique_student_course
                ON waitlist(student_id, course_id)
            `);
        }
        console.log('✅ Ensured waitlist table exists');
    } catch (e) {
        console.log('ℹ️ Waitlist table check skipped:', e.message || e);
    }
}

async function ensurePaymentMethodColumn(dbConfig) {
    try {
        if (dbConfig.isProduction) {
            await dbConfig.run('ALTER TABLE registrations ADD COLUMN IF NOT EXISTS payment_method VARCHAR(10)');
        } else {
            await dbConfig.run('ALTER TABLE registrations ADD COLUMN payment_method TEXT').catch(() => {});
        }
        console.log('✅ Ensured registrations.payment_method column exists');
    } catch (e) {
        console.log('ℹ️ payment_method column check skipped:', e.message || e);
    }
}

async function ensureCancellationColumns(dbConfig) {
    try {
        if (dbConfig.isProduction) {
            await dbConfig.run('ALTER TABLE registrations ADD COLUMN IF NOT EXISTS canceled_at TIMESTAMP');
            await dbConfig.run('ALTER TABLE registrations ADD COLUMN IF NOT EXISTS canceled_by INTEGER');
            await dbConfig.run('ALTER TABLE registrations ADD COLUMN IF NOT EXISTS cancellation_reason TEXT');
        } else {
            await dbConfig.run('ALTER TABLE registrations ADD COLUMN canceled_at TEXT').catch(() => {});
            await dbConfig.run('ALTER TABLE registrations ADD COLUMN canceled_by INTEGER').catch(() => {});
            await dbConfig.run('ALTER TABLE registrations ADD COLUMN cancellation_reason TEXT').catch(() => {});
        }
        console.log('✅ Ensured registrations cancellation audit columns exist');
    } catch (e) {
        console.log('ℹ️ registrations cancellation columns check skipped:', e.message || e);
    }
}

async function ensureWaitlistRegistrationColumns(dbConfig) {
    try {
        if (dbConfig.isProduction) {
            await dbConfig.run('ALTER TABLE registrations ADD COLUMN IF NOT EXISTS created_from_waitlist BOOLEAN DEFAULT FALSE');
            await dbConfig.run('ALTER TABLE registrations ADD COLUMN IF NOT EXISTS waitlist_notification_sent_at TIMESTAMP NULL');
        } else {
            await dbConfig.run('ALTER TABLE registrations ADD COLUMN created_from_waitlist INTEGER DEFAULT 0').catch(() => {});
            await dbConfig.run('ALTER TABLE registrations ADD COLUMN waitlist_notification_sent_at TEXT').catch(() => {});
        }
        console.log('✅ Ensured registrations waitlist columns exist');
    } catch (e) {
        console.log('ℹ️ registrations waitlist columns check skipped:', e.message || e);
    }
}

/**
 * Class fields (Oct 2026): a class has a list of dates and an instructor;
 * a registration can record the specific dates a student picked.
 * Dates are stored as a JSON array of 'YYYY-MM-DD' strings.
 */
async function ensureClassFieldColumns(dbConfig) {
    try {
        if (dbConfig.isProduction) {
            await dbConfig.run('ALTER TABLE courses ADD COLUMN IF NOT EXISTS session_dates TEXT');
            await dbConfig.run('ALTER TABLE courses ADD COLUMN IF NOT EXISTS instructor VARCHAR(255)');
            await dbConfig.run("ALTER TABLE courses ADD COLUMN IF NOT EXISTS required_student_type VARCHAR(20) DEFAULT 'any'");
            await dbConfig.run('ALTER TABLE registrations ADD COLUMN IF NOT EXISTS selected_dates TEXT');
            await dbConfig.run('ALTER TABLE registrations ADD COLUMN IF NOT EXISTS registration_type VARCHAR(50)');
            await dbConfig.run('ALTER TABLE courses ADD COLUMN IF NOT EXISTS registration_open BOOLEAN DEFAULT TRUE');
            await dbConfig.run('ALTER TABLE students ADD COLUMN IF NOT EXISTS admin_notes TEXT');
            await dbConfig.run('ALTER TABLE students ADD COLUMN IF NOT EXISTS archived_at TIMESTAMP');
            await dbConfig.run('ALTER TABLE students ADD COLUMN IF NOT EXISTS is_tester BOOLEAN DEFAULT FALSE');
            await dbConfig.run('ALTER TABLE registrations ADD COLUMN IF NOT EXISTS is_test BOOLEAN DEFAULT FALSE');
            await dbConfig.run('ALTER TABLE waitlist ADD COLUMN IF NOT EXISTS registration_id INTEGER');
        } else {
            await dbConfig.run('ALTER TABLE courses ADD COLUMN session_dates TEXT').catch(() => {});
            await dbConfig.run('ALTER TABLE courses ADD COLUMN instructor TEXT').catch(() => {});
            await dbConfig.run("ALTER TABLE courses ADD COLUMN required_student_type TEXT DEFAULT 'any'").catch(() => {});
            await dbConfig.run('ALTER TABLE registrations ADD COLUMN selected_dates TEXT').catch(() => {});
            await dbConfig.run('ALTER TABLE registrations ADD COLUMN registration_type TEXT').catch(() => {});
            await dbConfig.run('ALTER TABLE courses ADD COLUMN registration_open INTEGER DEFAULT 1').catch(() => {});
            await dbConfig.run('ALTER TABLE students ADD COLUMN admin_notes TEXT').catch(() => {});
            await dbConfig.run('ALTER TABLE students ADD COLUMN archived_at TIMESTAMP').catch(() => {});
            await dbConfig.run('ALTER TABLE students ADD COLUMN is_tester INTEGER DEFAULT 0').catch(() => {});
            await dbConfig.run('ALTER TABLE registrations ADD COLUMN is_test INTEGER DEFAULT 0').catch(() => {});
            await dbConfig.run('ALTER TABLE waitlist ADD COLUMN registration_id INTEGER').catch(() => {});
        }
        console.log('✅ Ensured class field columns exist');
    } catch (e) {
        console.log('ℹ️ class field columns check skipped:', e.message || e);
    }
}

/**
 * Combos (Oct 2026): a bundle of classes sold together at one price.
 * Registering for a combo creates one registration per class; they share
 * a combo_group so the admin can confirm or cancel them together.
 */
async function ensureComboTables(dbConfig) {
    try {
        const pk = dbConfig.isProduction ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
        const bool = dbConfig.isProduction ? 'BOOLEAN DEFAULT TRUE' : 'INTEGER DEFAULT 1';
        await dbConfig.run(`CREATE TABLE IF NOT EXISTS combos (
            id ${pk},
            name VARCHAR(255) NOT NULL,
            description TEXT,
            price DECIMAL(10,2) NOT NULL,
            is_active ${bool},
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`);
        await dbConfig.run(`CREATE TABLE IF NOT EXISTS combo_classes (
            combo_id INTEGER NOT NULL,
            course_id INTEGER NOT NULL,
            PRIMARY KEY (combo_id, course_id)
        )`);
        if (dbConfig.isProduction) {
            await dbConfig.run('ALTER TABLE registrations ADD COLUMN IF NOT EXISTS combo_id INTEGER');
            await dbConfig.run('ALTER TABLE registrations ADD COLUMN IF NOT EXISTS combo_group VARCHAR(64)');
        } else {
            await dbConfig.run('ALTER TABLE registrations ADD COLUMN combo_id INTEGER').catch(() => {});
            await dbConfig.run('ALTER TABLE registrations ADD COLUMN combo_group TEXT').catch(() => {});
        }
        console.log('✅ Ensured combo tables exist');
    } catch (e) {
        console.log('ℹ️ combo tables check skipped:', e.message || e);
    }
}

/**
 * Lite admin (Oct 2026): helpers the admin approves by email. They set their
 * own password on first sign-in at /admin-lite (password_hash stays NULL until then).
 * registrations.handled_by records who accepted/cancelled ('admin' or an email).
 * courses.registration_closed_at: when the class stopped taking registrations
 * (helpers see open classes plus those closed in the last 7 days).
 */
async function ensureTeamTable(dbConfig) {
    try {
        const pk = dbConfig.isProduction ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
        await dbConfig.run(`CREATE TABLE IF NOT EXISTS team_members (
            id ${pk},
            email VARCHAR(255) NOT NULL UNIQUE,
            password_hash VARCHAR(255),
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            last_login TIMESTAMP
        )`);
        if (dbConfig.isProduction) {
            await dbConfig.run('ALTER TABLE registrations ADD COLUMN IF NOT EXISTS handled_by VARCHAR(255)');
            await dbConfig.run('ALTER TABLE students ADD COLUMN IF NOT EXISTS teaches_as VARCHAR(100)');
            await dbConfig.run('ALTER TABLE courses ADD COLUMN IF NOT EXISTS registration_closed_at TIMESTAMP');
            await dbConfig.run('ALTER TABLE waitlist ADD COLUMN IF NOT EXISTS link_opened_at TIMESTAMP');
        } else {
            await dbConfig.run('ALTER TABLE registrations ADD COLUMN handled_by TEXT').catch(() => {});
            await dbConfig.run('ALTER TABLE students ADD COLUMN teaches_as TEXT').catch(() => {});
            await dbConfig.run('ALTER TABLE courses ADD COLUMN registration_closed_at TIMESTAMP').catch(() => {});
            await dbConfig.run('ALTER TABLE waitlist ADD COLUMN link_opened_at TIMESTAMP').catch(() => {});
        }
        console.log('✅ Ensured team_members table exists');
    } catch (e) {
        console.log('ℹ️ team table check skipped:', e.message || e);
    }
}

/**
 * Attendance (Nov 2026): everyone registered for a class date counts as attended
 * unless marked "No show". attendance_no_shows: one row per no show (registration + date).
 * attendance_checks: someone pressed "Done" for that class date (who and when).
 */
async function ensureAttendanceTables(dbConfig) {
    try {
        const pk = dbConfig.isProduction ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
        await dbConfig.run(`CREATE TABLE IF NOT EXISTS attendance_no_shows (
            id ${pk},
            registration_id INTEGER NOT NULL,
            course_id INTEGER NOT NULL,
            class_date VARCHAR(10) NOT NULL,
            marked_by VARCHAR(255),
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            UNIQUE (registration_id, class_date)
        )`);
        await dbConfig.run(`CREATE TABLE IF NOT EXISTS attendance_checks (
            id ${pk},
            course_id INTEGER NOT NULL,
            class_date VARCHAR(10) NOT NULL,
            checked_by VARCHAR(255),
            checked_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            UNIQUE (course_id, class_date)
        )`);
        console.log('✅ Ensured attendance tables exist');
    } catch (e) {
        console.log('ℹ️ attendance table check skipped:', e.message || e);
    }
}

// Admin sign-in sessions (see DbSessionStore in server.js)
/**
 * Crew seasons (Nov 2026): one registration for a whole crew practice season.
 * crew_seasons.config (JSON): events, practice dates (time, venue, mandatory_for),
 * venues, months (fee + the course that holds that month's dates), max_skips.
 * season_signups: one per dancer (event answers, skipped dates, plan 'full' | 'monthly').
 * Each month is a normal crew_practice course (courses.season_id), and each signup
 * has one registration per month (registrations.season_signup_id), so payments,
 * the lite admin, attendance and My classes work as for any other class.
 */
async function ensureSeasonTables(dbConfig) {
    try {
        const pk = dbConfig.isProduction ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
        await dbConfig.run(`CREATE TABLE IF NOT EXISTS crew_seasons (
            id ${pk},
            slug VARCHAR(50) NOT NULL UNIQUE,
            name VARCHAR(255) NOT NULL,
            config TEXT NOT NULL,
            announcement_sent_at TIMESTAMP,
            announcement_count INTEGER,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`);
        await dbConfig.run(`CREATE TABLE IF NOT EXISTS season_signups (
            id ${pk},
            season_id INTEGER NOT NULL,
            student_id INTEGER NOT NULL,
            events TEXT,
            skipped TEXT,
            plan VARCHAR(10) NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            UNIQUE (season_id, student_id)
        )`);
        if (dbConfig.isProduction) {
            await dbConfig.run('ALTER TABLE courses ADD COLUMN IF NOT EXISTS season_id INTEGER');
            await dbConfig.run('ALTER TABLE registrations ADD COLUMN IF NOT EXISTS season_signup_id INTEGER');
        } else {
            await dbConfig.run('ALTER TABLE courses ADD COLUMN season_id INTEGER').catch(() => {});
            await dbConfig.run('ALTER TABLE registrations ADD COLUMN season_signup_id INTEGER').catch(() => {});
        }
        console.log('✅ Ensured crew season tables exist');
    } catch (e) {
        console.log('ℹ️ crew season table check skipped:', e.message || e);
    }
}

async function ensureSessionTable(dbConfig) {
    try {
        await dbConfig.run(`CREATE TABLE IF NOT EXISTS app_sessions (
            sid VARCHAR(255) PRIMARY KEY,
            sess TEXT NOT NULL,
            expire TIMESTAMP NOT NULL
        )`);
        // Clear out expired sign-ins
        await dbConfig.run('DELETE FROM app_sessions WHERE expire < CURRENT_TIMESTAMP').catch(() => {});
        console.log('✅ Ensured session table exists');
    } catch (e) {
        console.log('ℹ️ session table check skipped:', e.message || e);
    }
}

async function ensureChoreographyColumns(dbConfig) {
    try {
        if (dbConfig.isProduction) {
            await dbConfig.run('ALTER TABLE courses ADD COLUMN IF NOT EXISTS song_name VARCHAR(255)');
            await dbConfig.run('ALTER TABLE courses ADD COLUMN IF NOT EXISTS movie_name VARCHAR(255)');
            await dbConfig.run('ALTER TABLE courses ADD COLUMN IF NOT EXISTS language VARCHAR(50)');
            await dbConfig.run('ALTER TABLE courses ADD COLUMN IF NOT EXISTS series_slot INTEGER');
            await dbConfig.run('ALTER TABLE courses ADD COLUMN IF NOT EXISTS is_hidden BOOLEAN DEFAULT FALSE');
        } else {
            await dbConfig.run('ALTER TABLE courses ADD COLUMN song_name TEXT').catch(() => {});
            await dbConfig.run('ALTER TABLE courses ADD COLUMN movie_name TEXT').catch(() => {});
            await dbConfig.run('ALTER TABLE courses ADD COLUMN language TEXT').catch(() => {});
            await dbConfig.run('ALTER TABLE courses ADD COLUMN series_slot INTEGER').catch(() => {});
            await dbConfig.run('ALTER TABLE courses ADD COLUMN is_hidden INTEGER DEFAULT 0').catch(() => {});
        }
        console.log('✅ Ensured courses choreography columns exist');
    } catch (e) {
        console.log('ℹ️ courses choreography columns check skipped:', e.message || e);
    }
}


async function ensureStudentProfileColumns(dbConfig) {
    try {
        if (dbConfig.isProduction) {
            await dbConfig.run('ALTER TABLE students ADD COLUMN IF NOT EXISTS student_type VARCHAR(20) DEFAULT \'general\'');
            await dbConfig.run('ALTER TABLE students ADD COLUMN IF NOT EXISTS profile_complete BOOLEAN DEFAULT FALSE');
            await dbConfig.run('ALTER TABLE students ADD COLUMN IF NOT EXISTS admin_classified BOOLEAN DEFAULT FALSE');
            await dbConfig.run('ALTER TABLE students ADD COLUMN IF NOT EXISTS instagram_handle VARCHAR(255)');
            await dbConfig.run('ALTER TABLE courses ADD COLUMN IF NOT EXISTS required_student_type VARCHAR(20) DEFAULT \'any\'');
        } else {
            await dbConfig.run('ALTER TABLE students ADD COLUMN student_type TEXT DEFAULT \'general\'').catch(() => {});
            await dbConfig.run('ALTER TABLE students ADD COLUMN profile_complete INTEGER DEFAULT 0').catch(() => {});
            await dbConfig.run('ALTER TABLE students ADD COLUMN admin_classified INTEGER DEFAULT 0').catch(() => {});
            await dbConfig.run('ALTER TABLE students ADD COLUMN instagram_handle TEXT').catch(() => {});
            await dbConfig.run('ALTER TABLE courses ADD COLUMN required_student_type TEXT DEFAULT \'any\'').catch(() => {});
        }
        console.log('✅ Ensured student profile and access control columns exist');
    } catch (e) {
        console.log('ℹ️ Student profile columns check skipped:', e.message || e);
    }
}


module.exports = {
    initializeDatabase,
    ensureSchema
};
