const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const { MongoClient, ServerApiVersion, ObjectId } = require('mongodb');
const jwt = require('jsonwebtoken');
require('dotenv').config();

const app = express();
const port = process.env.PORT || 5000;

app.use(cors({
  origin: ['http://localhost:5173', 'http://localhost:5174', 'http://localhost:5175', 'http://localhost:5176'],
  credentials: true
}));
app.use(express.json());
app.use(cookieParser());

const uri = `mongodb://${process.env.DB_USER}:${process.env.DB_PASS}@ac-u9ky6zf-shard-00-00.cnkemum.mongodb.net:27017,ac-u9ky6zf-shard-00-01.cnkemum.mongodb.net:27017,ac-u9ky6zf-shard-00-02.cnkemum.mongodb.net:27017/petAdoptionDB?ssl=true&replicaSet=atlas-4rntyi-shard-0&authSource=admin&retryWrites=true&w=majority`;

const client = new MongoClient(uri, {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  },
  serverSelectionTimeoutMS: 30000,
  connectTimeoutMS: 30000,
});

// Verify Token Middleware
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
      res.cookie('token', token, {
        httpOnly: true,
        secure: false,
        sameSite: 'strict',
      }).send({ success: true });
    });

    app.post('/logout', async (req, res) => {
      res.clearCookie('token', { maxAge: 0 }).send({ success: true });
    });

    // ============ PETS ROUTES ============

    // সব pet পাও (search + filter সহ)
    app.get('/pets', async (req, res) => {
      const { search, species } = req.query;
      const query = {};
      if (search) query.name = { $regex: search, $options: 'i' };
      if (species && species !== 'all') query.species = species;
      const result = await petsCollection.find(query).toArray();
      res.send(result);
    });

    // একটা pet এর details
    app.get('/pets/:id', async (req, res) => {
      const id = req.params.id;
      const query = { _id: new ObjectId(id) };
      const result = await petsCollection.findOne(query);
      res.send(result);
    });

    // Owner এর সব pet
    app.get('/pets/owner/:email', verifyToken, async (req, res) => {
      const email = req.params.email;
      const query = { ownerEmail: email };
      const result = await petsCollection.find(query).toArray();
      res.send(result);
    });

    // নতুন pet add করো
    app.post('/pets', verifyToken, async (req, res) => {
      const pet = req.body;
      pet.status = 'available';
      pet.createdAt = new Date();
      const result = await petsCollection.insertOne(pet);
      res.send(result);
    });

    // Pet update করো
    app.patch('/pets/:id', verifyToken, async (req, res) => {
      const id = req.params.id;
      const updatedPet = req.body;
      const filter = { _id: new ObjectId(id) };
      const updateDoc = { $set: updatedPet };
      const result = await petsCollection.updateOne(filter, updateDoc);
      res.send(result);
    });

    // Pet delete করো
    app.delete('/pets/:id', verifyToken, async (req, res) => {
      const id = req.params.id;
      const query = { _id: new ObjectId(id) };
      const result = await petsCollection.deleteOne(query);
      res.send(result);
    });

    // ============ ADOPTION REQUEST ROUTES ============

    // নতুন request submit করো
    app.post('/adoption-requests', verifyToken, async (req, res) => {
      const request = req.body;
      request.status = 'pending';
      request.requestDate = new Date();
      const result = await requestsCollection.insertOne(request);
      res.send(result);
    });

    // একটা pet এর সব request (owner দেখবে)
    app.get('/adoption-requests/pet/:petId', verifyToken, async (req, res) => {
      const petId = req.params.petId;
      const query = { petId: petId };
      const result = await requestsCollection.find(query).toArray();
      res.send(result);
    });

    // একজন user এর সব request (My Requests page)
    app.get('/adoption-requests/user/:email', verifyToken, async (req, res) => {
      const email = req.params.email;
      const query = { requesterEmail: email };
      const result = await requestsCollection.find(query).toArray();
      res.send(result);
    });

    // Request approve করো
    app.patch('/adoption-requests/:id/approve', verifyToken, async (req, res) => {
      const id = req.params.id;
      const { petId } = req.body;

      // এই request approve করো
      await requestsCollection.updateOne(
        { _id: new ObjectId(id) },
        { $set: { status: 'approved' } }
      );

      // বাকি সব pending request reject করো
      await requestsCollection.updateMany(
        { petId: petId, _id: { $ne: new ObjectId(id) }, status: 'pending' },
        { $set: { status: 'rejected' } }
      );

      // Pet কে adopted mark করো
      await petsCollection.updateOne(
        { _id: new ObjectId(petId) },
        { $set: { status: 'adopted' } }
      );

      res.send({ success: true });
    });

    // Request reject করো
    app.patch('/adoption-requests/:id/reject', verifyToken, async (req, res) => {
      const id = req.params.id;
      const result = await requestsCollection.updateOne(
        { _id: new ObjectId(id) },
        { $set: { status: 'rejected' } }
      );
      res.send(result);
    });

    // Request cancel/delete করো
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
    console.log(error);
  }
}

run();

app.listen(port, () => {
  console.log(`Server running on port ${port}`);
});