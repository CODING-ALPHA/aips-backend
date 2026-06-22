import mongoose from 'mongoose';
import * as dotenv from 'dotenv';

dotenv.config();

const TaskSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
    title: String,
    description: String,
    durationMinutes: Number,
    priority: { type: String, enum: ['high', 'medium', 'low'] },
    deadline: Date,
    scheduledStart: Date,
    scheduledEnd: Date,
    status: {
      type: String,
      enum: ['pending', 'in_progress', 'complete', 'deferred'],
      default: 'pending',
    },
    deferredToDate: Date,
    completedAt: Date,
    isManualOverride: { type: Boolean, default: false },
  },
  { timestamps: true },
);

const UserSchema = new mongoose.Schema(
  {
    name: String,
    email: { type: String, unique: true, lowercase: true },
    passwordHash: String,
    workStartTime: { type: String, default: '08:00' },
    workEndTime: { type: String, default: '18:00' },
    notificationsEnabled: { type: Boolean, default: true },
    refreshTokenHash: String,
  },
  { timestamps: true },
);

const TaskModel = mongoose.model('Task', TaskSchema);
const UserModel = mongoose.model('User', UserSchema);

async function checkOverlaps() {
  const uri = process.env.MONGO_URI ?? 'mongodb://localhost:27017/aips';
  console.log(`Connecting to ${uri}…`);
  await mongoose.connect(uri);

  // May 8, 2026
  const startOfDay = new Date(2026, 4, 8, 0, 0, 0);
  const endOfDay = new Date(2026, 4, 8, 23, 59, 59);

  const tasks = await TaskModel.find({
    scheduledStart: { $gte: startOfDay, $lte: endOfDay },
    status: { $ne: 'deferred' },
  })
    .populate('userId', 'name email')
    .sort({ scheduledStart: 1 });

  console.log(`\n📅 Tasks on May 8, 2026:\n`);

  for (const task of tasks) {
    const user = task.userId as any;
    console.log(`${task.title}`);
    console.log(`  User: ${user.name}`);
    console.log(`  Start: ${task.scheduledStart?.toLocaleString()}`);
    console.log(`  End: ${task.scheduledEnd?.toLocaleString()}`);
    console.log(`  Status: ${task.status}`);
    console.log();
  }

  // Check for overlaps
  console.log(`\n🔍 Checking for overlaps:\n`);
  let hasOverlaps = false;

  for (let i = 0; i < tasks.length; i++) {
    for (let j = i + 1; j < tasks.length; j++) {
      const t1 = tasks[i];
      const t2 = tasks[j];

      // Same user check
      if (
        (t1.userId as any)._id.toString() === (t2.userId as any)._id.toString()
      ) {
        const start1 = t1.scheduledStart!.getTime();
        const end1 = t1.scheduledEnd!.getTime();
        const start2 = t2.scheduledStart!.getTime();
        const end2 = t2.scheduledEnd!.getTime();

        // Check if they overlap
        if (start1 < end2 && start2 < end1) {
          hasOverlaps = true;
          const user = t1.userId as any;
          console.log(`⚠️ OVERLAP for ${user.name}:`);
          console.log(`  Task 1: ${t1.title}`);
          console.log(
            `    ${t1.scheduledStart?.toLocaleTimeString()} - ${t1.scheduledEnd?.toLocaleTimeString()}`,
          );
          console.log(`  Task 2: ${t2.title}`);
          console.log(
            `    ${t2.scheduledStart?.toLocaleTimeString()} - ${t2.scheduledEnd?.toLocaleTimeString()}`,
          );
          console.log();
        }
      }
    }
  }

  if (!hasOverlaps) {
    console.log('✅ No overlaps found!');
  }

  await mongoose.disconnect();
}

checkOverlaps().catch((err) => {
  console.error('Error:', err);
  process.exit(1);
});
