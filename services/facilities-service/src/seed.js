const mongoose = require('mongoose');
const { loadConfig } = require('./config/env');
const { connectDatabase, databaseErrorMessage } = require('./config/database');
const { seedFacultyDirectory } = require('./services/seed-faculty-directory');

async function main() {
  let config;
  try {
    config = loadConfig();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
    return;
  }
  try {
    await connectDatabase(config);
    const result = await seedFacultyDirectory(mongoose.connection.db);
    console.log(`Faculty directory: ${result.inserted} inserted; ${result.count} official rooms present in ${config.dbName}.`);
    if (result.preservedDemoRecords) {
      console.warn(`Preserved ${result.preservedDemoRecords} existing demo-code records. Review bookings, references and admin edits before any removal; no relationships were reassigned.`);
    }
    if (result.count !== 15) {
      console.error('Expected exactly 15 official room codes. Review duplicate room codes; no existing records were removed.');
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(error.code === 11000
      ? 'Seed stopped on an existing identifier conflict. Review duplicate codes or identifiers; existing records were preserved.'
      : databaseErrorMessage(error));
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect().catch(() => {
      console.error('MongoDB disconnect failed.');
      process.exitCode = 1;
    });
  }
}

main().catch(() => {
  console.error('Faculty directory seed failed.');
  process.exitCode = 1;
});
