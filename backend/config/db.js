const mongoose = require('mongoose');

async function connectDB() {
  const mongoUri = process.env.MONGO_URI;

  if (!mongoUri || mongoUri === 'your_mongodb_atlas_connection_string') {
    throw new Error('MONGO_URI is not configured in backend/.env');
  }

  await mongoose.connect(mongoUri, {
    dbName: 'swiftparcel',
  });

  console.log('MongoDB Atlas connected (database: swiftparcel)');
}

module.exports = connectDB;
