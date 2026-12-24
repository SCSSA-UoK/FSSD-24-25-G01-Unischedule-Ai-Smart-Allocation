const mongoose = require('mongoose');

async function connectDb(config) {
  const uri = config.mongoUri;
  const dbName = config.operationsDb;

  try {
    await mongoose.connect(uri, {
      dbName,
      serverSelectionTimeoutMS: 5000
    });
    console.log(`Connected to MongoDB database: ${dbName}`);
  } catch (error) {
    const message = 'Operations MongoDB connection failed. Check OPERATIONS_MONGODB_URI (or MONGODB_URI) and MongoDB availability.';
    if (!config.allowInMemoryStorage) {
      throw new Error(message);
    }
    console.warn(`${message} Using in-memory storage in explicit mock/test mode.`);
  }
}

async function disconnectDb() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}

module.exports = { connectDb, disconnectDb };
