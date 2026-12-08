require('dotenv').config();
const bcrypt = require('bcrypt');
const mongoose = require('mongoose');
const connectDB = require('./config/db');
const Customer = require('./models/Customer');
const Hub = require('./models/Hub');

const INITIAL_HUBS = [
  {
    name: 'Ahmedabad Central Hub',
    city: 'Ahmedabad',
    pincode: '380001',
    isOperational: true,
  },
  {
    name: 'Surat South Hub',
    city: 'Surat',
    pincode: '395007',
    isOperational: true,
  },
  {
    name: 'Vadodara Maintenance Hub',
    city: 'Vadodara',
    pincode: '390001',
    isOperational: false,
  },
];

async function seedDatabase() {
  const agentName = process.env.SEED_AGENT_NAME || 'SwiftParcel Agent';
  const agentEmail = (process.env.SEED_AGENT_EMAIL || '').trim().toLowerCase();
  const agentPassword = process.env.SEED_AGENT_PASSWORD;

  if (!agentEmail || !agentPassword) {
    throw new Error('SEED_AGENT_EMAIL and SEED_AGENT_PASSWORD must be set in backend/.env');
  }

  await connectDB();

  for (const hubData of INITIAL_HUBS) {
    await Hub.findOneAndUpdate(
      { name: hubData.name, pincode: hubData.pincode },
      hubData,
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
  }
  console.log('Seeded 3 hubs (2 operational, 1 non-operational).');

  const hashedPassword = await bcrypt.hash(agentPassword, 10);
  await Customer.findOneAndUpdate(
    { email: agentEmail },
    {
      name: agentName,
      email: agentEmail,
      password: hashedPassword,
      role: 'agent',
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  console.log(`Seeded agent account: ${agentEmail}`);
}

seedDatabase()
  .then(async () => {
    await mongoose.connection.close();
    console.log('Seed completed successfully.');
    process.exit(0);
  })
  .catch(async (err) => {
    console.error('Seed failed:', err.message);
    if (mongoose.connection.readyState !== 0) {
      await mongoose.connection.close();
    }
    process.exit(1);
  });
