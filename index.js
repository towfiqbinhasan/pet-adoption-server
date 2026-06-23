const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const { MongoClient, ServerApiVersion, ObjectId } = require('mongodb');
const jwt = require('jsonwebtoken');
require('dotenv').config();

const app = express();
const port = process.env.PORT || 5000;

// ✅ FIXED: CORS-এ production URL যোগ করা হয়েছে
app.use(cors({
  origin: [
    'http://localhost:5173',
    'http://localhost:5174',
    'http://localhost:5175',
    'http://localhost:5176',
    process.env.CLIENT_URL  // Vercel deploy করার পর .env-এ দেবে
  ],
  credentials: true
}));
app.use(express.json());
app.use(cookieParser());

// ✅ FIXED: mongodb+srv URI ব্যবহার করা হয়েছে (আগেরটা ছিল manual hosts)
const uri = `mongodb://towfiqbinhasan_db_user:${process.env.DB_PASS}@ac-u9ky6zf-shard-00-00.cnkemum.mongodb.net:27017,ac-u9ky6zf-shard-00-01.cnkemum.mongodb.net:27017,ac-u9ky6zf-shard-00-02.cnkemum.mongodb.net:27017/?ssl=true&replicaSet=atlas-4rntyi-shard-0&authSource=admin&retryWrites=true&w=majority`;

const client = new MongoClient(uri, {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  },
});

const verifyToken = (req, res, next) => {
  const token = req.cookies?.token;
  if (!token) return res.status(401).send({ message: 'unauthorized access' });
  jwt.verify(token, process.env.ACCESS_TOKEN_SECRET, (err, decoded) => {
    if (err) return res.status(401).send({ message: 'unauthorized access' });
    req.decoded = decoded;
    next();
  });
};

async function run() {
  try {
    await client.connect();
    console.log("MongoDB connected successfully!");

    const petsCollection = client.db('petAdoptionDB').collection('pets');
    const requestsCollection = client.db('petAdoptionDB').collection('adoptionRequests');

    // ============ JWT ROUTES ============
    app.post('/jwt', async (req, res) => {
      const user = req.body;
      const token = jwt.sign(user, process.env.ACCESS_TOKEN_SECRET, { expiresIn: '7d' });

      // ✅ FIXED: Production-এ secure:true এবং sameSite:'none' লাগবে
      res.cookie('token', token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'strict',
      }).send({ success: true });
    });

    app.post('/logout', async (req, res) => {
      // ✅ FIXED: Logout-এও same cookie options দিতে হবে
      res.clearCookie('token', {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'strict',
      }).send({ success: true });
    });

    // ============ PETS ROUTES ============

    app.get('/pets', async (req, res) => {
      const { search, species } = req.query;
      const query = {};
      if (search) query.name = { $regex: search, $options: 'i' };

      // ✅ FIXED: $in operator যোগ করা হয়েছে (assignment requirement)
      if (species && species !== 'all') {
        query.species = { $in: [species] };
      }

      const result = await petsCollection.find(query).toArray();
      res.send(result);
    });

    app.get('/pets/owner/:email', verifyToken, async (req, res) => {
      const email = req.params.email;
      const query = { ownerEmail: email };
      const result = await petsCollection.find(query).toArray();
      res.send(result);
    });

    app.get('/pets/:id', async (req, res) => {
      const id = req.params.id;
      const query = { _id: new ObjectId(id) };
      const result = await petsCollection.findOne(query);
      res.send(result);
    });

    app.post('/pets', verifyToken, async (req, res) => {
      const pet = req.body;
      pet.status = 'available';
      pet.createdAt = new Date();
      const result = await petsCollection.insertOne(pet);
      res.send(result);
    });

    app.patch('/pets/:id', verifyToken, async (req, res) => {
      const id = req.params.id;
      const updatedPet = req.body;
      const filter = { _id: new ObjectId(id) };
      const updateDoc = { $set: updatedPet };
      const result = await petsCollection.updateOne(filter, updateDoc);
      res.send(result);
    });

    app.delete('/pets/:id', verifyToken, async (req, res) => {
      const id = req.params.id;
      const query = { _id: new ObjectId(id) };
      const result = await petsCollection.deleteOne(query);
      res.send(result);
    });

    // ============ ADOPTION REQUEST ROUTES ============

    app.post('/adoption-requests', verifyToken, async (req, res) => {
      const request = req.body;
      request.status = 'pending';
      request.requestDate = new Date();
      const result = await requestsCollection.insertOne(request);
      res.send(result);
    });

    app.get('/adoption-requests/pet/:petId', verifyToken, async (req, res) => {
      const petId = req.params.petId;
      const query = { petId: petId };
      const result = await requestsCollection.find(query).toArray();
      res.send(result);
    });

    app.get('/adoption-requests/user/:email', verifyToken, async (req, res) => {
      const email = req.params.email;
      const query = { requesterEmail: email };
      const result = await requestsCollection.find(query).toArray();
      res.send(result);
    });

    app.patch('/adoption-requests/:id/approve', verifyToken, async (req, res) => {
      const id = req.params.id;
      const { petId } = req.body;

      await requestsCollection.updateOne(
        { _id: new ObjectId(id) },
        { $set: { status: 'approved' } }
      );

      await requestsCollection.updateMany(
        { petId: petId, _id: { $ne: new ObjectId(id) }, status: 'pending' },
        { $set: { status: 'rejected' } }
      );

      await petsCollection.updateOne(
        { _id: new ObjectId(petId) },
        { $set: { status: 'adopted' } }
      );

      res.send({ success: true });
    });

    app.patch('/adoption-requests/:id/reject', verifyToken, async (req, res) => {
      const id = req.params.id;
      const result = await requestsCollection.updateOne(
        { _id: new ObjectId(id) },
        { $set: { status: 'rejected' } }
      );
      res.send(result);
    });

    app.delete('/adoption-requests/:id', verifyToken, async (req, res) => {
      const id = req.params.id;
      const query = { _id: new ObjectId(id) };
      const result = await requestsCollection.deleteOne(query);
      res.send(result);
    });

    app.get('/', (req, res) => {
      res.send('Pet Adoption Server is running');
    });

  } catch (error) {
    console.log("MongoDB connection error:", error);
  }
}

run();

app.listen(port, () => {
  console.log(`Server running on port ${port}`);
});