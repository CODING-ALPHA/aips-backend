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

async function findAllTasksOnDate() {
  const uri = process.env.MONGO_URI ?? 'mongodb://localhost:27017/aips';
  console.log(`Connecting to ${uri}…`);
  await mongoose.connect(uri);

  // Check all of May
  const startOfMonth = new Date(2026, 4, 1, 0, 0, 0);
  const endOfMonth = new Date(2026, 4, 31, 23, 59, 59);

  const allTasks = await TaskModel.find({
    scheduledStart: {
      $exists: true,
      $ne: null,
      $gte: startOfMonth,
      $lte: endOfMonth,
    },
  })
    .populate('userId', 'name email workStartTime workEndTime')
    .sort({ userId: 1, scheduledStart: 1 });

  console.log(`\n📅 ALL tasks in May 2026 with scheduled times:\n`);

  let currentUser = '';
  for (const task of allTasks) {
    const user = task.userId as any;
    if (user.name !== currentUser) {
      currentUser = user.name;
      console.log(
        `\n=== ${currentUser} (${user.workStartTime} - ${user.workEndTime}) ===\n`,
      );
    }

    const date = task.scheduledStart!.toLocaleDateString();
    const startTime = task.scheduledStart!.toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
    });
    const endTime = task.scheduledEnd!.toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
    });

    console.log(
      `${date} | ${startTime} - ${endTime} | ${task.durationMinutes}m | ${task.status} | ${task.title}`,
    );
  }

  await mongoose.disconnect();
}

findAllTasksOnDate().catch((err) => {
  console.error('Error:', err);
  process.exit(1);
});
