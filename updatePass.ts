import * as mongoose from 'mongoose';
import * as bcrypt from 'bcrypt';

async function run() {
  await mongoose.connect('mongodb://localhost:27017/aips');
  
  const UserSchema = new mongoose.Schema({}, { strict: false });
  const User = mongoose.model('User', UserSchema, 'users');

  const user = await User.findOne({});
  if (!user) {
    console.log('No user found in the database!');
    process.exit(1);
  }
  
  console.log(`Found user: ${user.get('name')}`);
  console.log(`Your email is: ${user.get('email')}`);
  
  const hash = await bcrypt.hash('dev123', 10);
  await User.updateOne(
    { _id: user.get('_id') },
    { $set: { passwordHash: hash } }
  );
  
  console.log('Password successfully changed to dev123');
  process.exit(0);
}

run().catch(console.error);
