import mongoose, { Types } from 'mongoose';
import * as bcrypt from 'bcrypt';
import * as dotenv from 'dotenv';

dotenv.config();

// ── Schemas ──────────────────────────────────────────────────────────────────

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

const DisruptionLogSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
    lostMinutes: Number,
    triggeredAt: Date,
    tasksRescheduled: Number,
    tasksDeferred: Number,
  },
  { timestamps: true },
);

const UserModel = mongoose.model('User', UserSchema);
const TaskModel = mongoose.model('Task', TaskSchema);
const DisruptionLogModel = mongoose.model('DisruptionLog', DisruptionLogSchema);

// ── Helpers ───────────────────────────────────────────────────────────────────

function dateOf(year: number, month: number, day: number, h = 0, m = 0) {
  return new Date(year, month - 1, day, h, m, 0, 0);
}

/** Random int between min and max inclusive */
function ri(min: number, max: number) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

/** Round to nearest 15-minute multiple (always a multiple of 15) */
function snap15(minutes: number): number {
  return Math.max(15, Math.round(minutes / 15) * 15);
}

/**
 * Place a task sequentially given a cursor (minutes-since-midnight).
 * Returns { start, end, snappedDuration, nextCursor } or null if it won't fit.
 * A 15-min gap is inserted between tasks so they don't touch.
 */
function placeTask(
  date: Date,
  durationMinutes: number,
  cursorMin: number, // current position in the day (minutes since midnight)
  workEndH: number,
): {
  start: Date;
  end: Date;
  snappedDuration: number;
  nextCursor: number;
} | null {
  const snappedDuration = snap15(durationMinutes);
  const workEndMin = workEndH * 60;

  if (cursorMin + snappedDuration > workEndMin) return null; // doesn't fit

  const endMin = cursorMin + snappedDuration;
  const y = date.getFullYear(),
    mo = date.getMonth() + 1,
    d = date.getDate();
  return {
    start: dateOf(y, mo, d, Math.floor(cursorMin / 60), cursorMin % 60),
    end: dateOf(y, mo, d, Math.floor(endMin / 60), endMin % 60),
    snappedDuration,
    nextCursor: endMin + 15, // 15-min gap before next task
  };
}

/** All weekdays in a given year/month */
function weekdaysInMonth(year: number, month: number): Date[] {
  const days: Date[] = [];
  const total = new Date(year, month, 0).getDate();
  for (let d = 1; d <= total; d++) {
    const day = new Date(year, month - 1, d);
    if (day.getDay() !== 0 && day.getDay() !== 6) days.push(day);
  }
  return days;
}

// ── User definitions ──────────────────────────────────────────────────────────

const USER_DEFS = [
  {
    name: 'Sarah Mitchell',
    email: 'sarah.mitchell@aips.dev',
    password: 'Password123!',
    workStartTime: '08:00',
    workEndTime: '18:00',
    workStartH: 8,
    workEndH: 18,
    role: 'Product Manager',
  },
  {
    name: 'James Okafor',
    email: 'james.okafor@aips.dev',
    password: 'Password123!',
    workStartTime: '09:00',
    workEndTime: '17:00',
    workStartH: 9,
    workEndH: 17,
    role: 'Software Engineer',
  },
  {
    name: 'Priya Sharma',
    email: 'priya.sharma@aips.dev',
    password: 'Password123!',
    workStartTime: '08:30',
    workEndTime: '17:30',
    workStartH: 8,
    workEndH: 17,
    role: 'UX Designer',
  },
];

// ── Task templates per role ───────────────────────────────────────────────────

const TASK_TEMPLATES: Record<
  string,
  Array<{
    title: string;
    description: string;
    durationMinutes: number;
    priority: 'high' | 'medium' | 'low';
  }>
> = {
  'Product Manager': [
    {
      title: 'Q2 Roadmap Planning Session',
      description:
        'Facilitate cross-functional session to align engineering, design, and marketing on Q2 priorities. Prepare slides, define success metrics, and capture action items.',
      durationMinutes: 120,
      priority: 'high',
    },
    {
      title: 'Stakeholder Update — Feature Launch',
      description:
        'Prepare and deliver a 20-minute executive summary on the upcoming feature launch timeline, blockers, and GTM strategy.',
      durationMinutes: 60,
      priority: 'high',
    },
    {
      title: 'User Interview — Onboarding Flow',
      description:
        'Conduct structured 45-minute interview with 2 power users about pain points in the new onboarding flow. Record findings in Notion.',
      durationMinutes: 90,
      priority: 'high',
    },
    {
      title: 'Write PRD: Notification Preferences',
      description:
        'Draft product requirements document for the notification preferences redesign including edge cases, A/B test plan, and acceptance criteria.',
      durationMinutes: 150,
      priority: 'high',
    },
    {
      title: 'Sprint Retrospective Facilitation',
      description:
        'Prepare retrospective board, run the session with the team, and document action items with owners and due dates.',
      durationMinutes: 60,
      priority: 'medium',
    },
    {
      title: 'Competitor Analysis: Scheduling Tools',
      description:
        'Benchmark 5 competitor scheduling products. Document feature gaps, pricing, UX patterns, and strategic differentiation opportunities.',
      durationMinutes: 180,
      priority: 'medium',
    },
    {
      title: 'Define OKRs for Analytics Module',
      description:
        'Draft OKRs for the analytics module for the next quarter. Align with company-level goals and validate with engineering lead.',
      durationMinutes: 90,
      priority: 'medium',
    },
    {
      title: 'Review Design Specs — Dashboard V2',
      description:
        'Review Figma designs for Dashboard V2 against accepted PRD. Leave detailed feedback and mark any open questions for the designer.',
      durationMinutes: 60,
      priority: 'medium',
    },
    {
      title: 'Backlog Grooming Session',
      description:
        'Prepare and run backlog grooming with the engineering team. Prioritise 15 tickets, write acceptance criteria for top 5, and estimate complexity.',
      durationMinutes: 90,
      priority: 'medium',
    },
    {
      title: 'Write Release Notes — v1.4.0',
      description:
        'Author user-facing release notes for v1.4.0 covering bug fixes, new features, and deprecations. Coordinate with support team.',
      durationMinutes: 45,
      priority: 'medium',
    },
    {
      title: 'Weekly 1:1 with Engineering Lead',
      description:
        'Review sprint velocity, discuss upcoming architecture decision on caching layer, and align on API versioning strategy.',
      durationMinutes: 45,
      priority: 'medium',
    },
    {
      title: 'Triage Support Tickets',
      description:
        'Review 30 open support tickets, categorise by severity, assign to relevant product areas, and update the bug tracking board.',
      durationMinutes: 60,
      priority: 'low',
    },
    {
      title: 'Update Product Wiki',
      description:
        'Update internal product wiki with decisions from Q1 planning, new feature specs, and deprecated endpoints.',
      durationMinutes: 60,
      priority: 'low',
    },
    {
      title: 'Monthly Metrics Review',
      description:
        'Pull and analyse key product metrics: DAU, task completion rate, scheduler adoption. Prepare a one-pager for the leadership sync.',
      durationMinutes: 90,
      priority: 'high',
    },
    {
      title: 'Customer Success Sync',
      description:
        'Weekly sync with the CS team to review escalations, feature requests from enterprise accounts, and churn risk signals.',
      durationMinutes: 45,
      priority: 'medium',
    },
    {
      title: 'Draft Go-To-Market Brief',
      description:
        'Write the GTM brief for the AI rescheduling feature. Include positioning, target segments, launch channels, and success metrics.',
      durationMinutes: 120,
      priority: 'high',
    },
    {
      title: 'Analyse Onboarding Funnel Drop-off',
      description:
        'Use Mixpanel to identify top 3 drop-off points in the onboarding funnel. Propose two experiments to address the largest gap.',
      durationMinutes: 90,
      priority: 'high',
    },
    {
      title: 'Prepare Board Presentation Slides',
      description:
        'Build deck for the quarterly board update covering product milestones, KPIs vs targets, and upcoming bets.',
      durationMinutes: 180,
      priority: 'high',
    },
    {
      title: 'Interview Debrief — Senior PM Candidate',
      description:
        'Collate structured interview feedback from 4 interviewers, write hiring recommendation memo, and present to hiring manager.',
      durationMinutes: 45,
      priority: 'medium',
    },
    {
      title: 'Review Legal for Privacy Policy Update',
      description:
        'Review proposed changes to the privacy policy with legal, identify any product surface areas affected, and plan UI copy updates.',
      durationMinutes: 60,
      priority: 'medium',
    },
  ],
  'Software Engineer': [
    {
      title: 'Implement JWT Refresh Token Rotation',
      description:
        'Build secure refresh token rotation strategy: invalidate old tokens on use, store hashed versions in DB, and handle concurrent refresh edge cases.',
      durationMinutes: 180,
      priority: 'high',
    },
    {
      title: 'Fix N+1 Query in Task List Endpoint',
      description:
        'Profile the GET /tasks endpoint, identify N+1 Mongoose query, and replace with a single aggregation pipeline. Add index if needed.',
      durationMinutes: 90,
      priority: 'high',
    },
    {
      title: 'Build Disruption Log Analytics Aggregation',
      description:
        'Write MongoDB aggregation pipeline to compute weekly disruption statistics: average lost minutes, rescheduling rate, peak disruption days.',
      durationMinutes: 120,
      priority: 'high',
    },
    {
      title: 'Write Unit Tests for Scheduling Service',
      description:
        'Achieve 80% coverage on the scheduling service. Focus on edge cases: overlapping windows, tasks exceeding work hours, priority tie-breaking.',
      durationMinutes: 150,
      priority: 'high',
    },
    {
      title: 'Set Up CI/CD Pipeline',
      description:
        'Configure GitHub Actions workflow: lint → test → build → deploy to staging on merge to main. Add environment secret management.',
      durationMinutes: 180,
      priority: 'high',
    },
    {
      title: 'Migrate Mongoose Schemas to Strict Mode',
      description:
        'Audit all schemas for missing strict mode, add validation rules, and ensure all optional fields have appropriate defaults.',
      durationMinutes: 90,
      priority: 'medium',
    },
    {
      title: 'Add Pagination to GET /tasks',
      description:
        'Implement cursor-based pagination for the tasks endpoint. Add page, limit, and cursor query params. Update Swagger docs.',
      durationMinutes: 120,
      priority: 'medium',
    },
    {
      title: 'Code Review — Scheduling PR #47',
      description:
        'Thorough review of the scheduling algorithm rewrite PR. Check for correctness, performance, test coverage, and adherence to existing patterns.',
      durationMinutes: 60,
      priority: 'medium',
    },
    {
      title: 'Optimise Startup Time',
      description:
        'Profile NestJS startup time. Identify heavy module initialisations and defer non-critical ones. Target < 500ms cold start.',
      durationMinutes: 90,
      priority: 'medium',
    },
    {
      title: 'Implement Rate Limiting Middleware',
      description:
        'Add @nestjs/throttler rate limiting to auth endpoints (max 5 requests/min) and task CRUD (max 60 requests/min).',
      durationMinutes: 75,
      priority: 'medium',
    },
    {
      title: 'Refactor Auth Module — Extract Guards',
      description:
        'Extract JWT and Local guards into a shared auth-guards module. Update imports across controllers to reduce duplication.',
      durationMinutes: 90,
      priority: 'medium',
    },
    {
      title: 'Write E2E Tests for Auth Flow',
      description:
        'Write end-to-end tests covering: register, login, access protected route, refresh token, and logout flows using Supertest.',
      durationMinutes: 150,
      priority: 'medium',
    },
    {
      title: 'Document REST API with Swagger',
      description:
        'Add @nestjs/swagger decorators to all controllers and DTOs. Generate and verify the OpenAPI spec, then publish to internal docs site.',
      durationMinutes: 120,
      priority: 'low',
    },
    {
      title: 'Fix Timezone Handling in Scheduler',
      description:
        'Audit all Date objects in the scheduling service for UTC vs local time issues. Use date-fns-tz to normalize work hour boundaries.',
      durationMinutes: 120,
      priority: 'high',
    },
    {
      title: 'Daily Stand-up and Sprint Planning',
      description:
        'Daily 15-minute stand-up to share blockers, then bi-weekly sprint planning to estimate and assign new tickets.',
      durationMinutes: 30,
      priority: 'low',
    },
    {
      title: 'Implement Task Search Endpoint',
      description:
        'Build GET /tasks/search with full-text search on title and description using MongoDB text indexes. Support priority and status filters.',
      durationMinutes: 150,
      priority: 'medium',
    },
    {
      title: 'Database Index Audit',
      description:
        'Run explain() on top 10 most-used queries. Identify missing compound indexes. Add and validate with before/after query plan comparison.',
      durationMinutes: 90,
      priority: 'medium',
    },
    {
      title: 'Add Logging with Winston',
      description:
        'Integrate Winston logger for structured JSON logs. Replace all console.log statements. Add request/response logging middleware.',
      durationMinutes: 120,
      priority: 'medium',
    },
    {
      title: 'Fix CORS Configuration for Mobile Clients',
      description:
        'Update CORS policy to allow mobile app origins. Add preflight caching headers and ensure credentials are handled correctly.',
      durationMinutes: 45,
      priority: 'high',
    },
    {
      title: 'Investigate Memory Leak in Scheduler',
      description:
        'Use heap snapshot comparison to identify memory leak in the scheduling service triggered by repeated disruption events. Patch and verify fix.',
      durationMinutes: 180,
      priority: 'high',
    },
  ],
  'UX Designer': [
    {
      title: 'Design Dashboard V2 — High Fidelity',
      description:
        'Create pixel-perfect Figma designs for Dashboard V2. Cover empty state, loaded state, error state, and mobile responsive breakpoints.',
      durationMinutes: 240,
      priority: 'high',
    },
    {
      title: 'Usability Test — Task Creation Flow',
      description:
        'Conduct 5 moderated usability tests on the task creation flow with the Maze prototype. Document findings and severity ratings.',
      durationMinutes: 120,
      priority: 'high',
    },
    {
      title: 'Design System Audit',
      description:
        'Audit the Figma design system for inconsistent spacing, colour token usage, and outdated components. Create a cleanup backlog.',
      durationMinutes: 180,
      priority: 'high',
    },
    {
      title: 'Redesign Notification Settings Page',
      description:
        'Redesign the notification settings page based on user interview findings. Explore 3 layout options and present to the PM for selection.',
      durationMinutes: 150,
      priority: 'high',
    },
    {
      title: 'Create Onboarding Illustrations',
      description:
        'Design 5 custom illustrations for the onboarding carousel. Match brand guidelines, export in SVG and PNG at 2x, and hand off to engineering.',
      durationMinutes: 180,
      priority: 'medium',
    },
    {
      title: 'Write UX Copy — Empty States',
      description:
        'Write microcopy for 8 empty state screens. Follow the voice and tone guide. Review with PM and iterate based on feedback.',
      durationMinutes: 90,
      priority: 'medium',
    },
    {
      title: 'Define Interaction Patterns — Drag & Drop',
      description:
        'Design and document drag-and-drop interaction patterns for task reordering. Create animated prototypes for developer handoff.',
      durationMinutes: 150,
      priority: 'medium',
    },
    {
      title: 'Accessibility Audit — WCAG 2.1 AA',
      description:
        'Audit all key screens against WCAG 2.1 AA criteria. Identify and prioritise contrast, focus, and ARIA label issues. Create remediation tickets.',
      durationMinutes: 180,
      priority: 'high',
    },
    {
      title: 'Weekly Design Review',
      description:
        'Present work-in-progress designs to the team for feedback. Facilitate critique session and update designs based on discussion outcomes.',
      durationMinutes: 60,
      priority: 'medium',
    },
    {
      title: 'Analyse Heatmap Data — Main Screen',
      description:
        'Review Hotjar heatmap and session recordings for the main dashboard. Identify confusion points and propose 2 layout changes.',
      durationMinutes: 90,
      priority: 'medium',
    },
    {
      title: 'Design Mobile Navigation — Bottom Tab Bar',
      description:
        'Design responsive bottom tab bar for the mobile app. Cover active, inactive, and badge notification states across all 5 tabs.',
      durationMinutes: 120,
      priority: 'medium',
    },
    {
      title: 'Prepare Design Handoff — Sprint 8',
      description:
        'Finalize all Sprint 8 designs in Figma. Annotate specs (padding, font sizes, colours), link assets, and update the dev handoff board.',
      durationMinutes: 90,
      priority: 'medium',
    },
    {
      title: 'Competitor UX Teardown',
      description:
        'Analyse UX of 4 competitor apps. Document user flows, UI patterns, strengths, and weaknesses. Present insights in a Loom video.',
      durationMinutes: 120,
      priority: 'low',
    },
    {
      title: 'Create A/B Test Variant — CTA Button',
      description:
        'Design two CTA button variants for the scheduler screen. Prepare specs for the engineering team and set up the Mixpanel event tracking plan.',
      durationMinutes: 75,
      priority: 'medium',
    },
    {
      title: 'Update Figma Component Library',
      description:
        'Update button, input, and card components in the shared Figma library with new brand colours and updated border radius tokens.',
      durationMinutes: 120,
      priority: 'medium',
    },
    {
      title: 'Design Loading Skeleton Screens',
      description:
        'Design skeleton loading states for task list, dashboard, and analytics screens. Match layout of actual content to reduce perceived load time.',
      durationMinutes: 90,
      priority: 'medium',
    },
    {
      title: 'User Journey Map — Power User',
      description:
        'Map the end-to-end journey of a power user over one week using the app. Identify moments of delight and friction. Present to the product team.',
      durationMinutes: 150,
      priority: 'high',
    },
    {
      title: 'Design Toast Notification System',
      description:
        'Design the toast notification component system: success, error, warning, info variants. Define position, timing, and dismissal behaviour.',
      durationMinutes: 90,
      priority: 'low',
    },
    {
      title: 'Prototype — Smart Reschedule Flow',
      description:
        'Build interactive prototype in Figma for the AI-powered reschedule flow. Cover trigger, confirmation modal, and outcome screen.',
      durationMinutes: 180,
      priority: 'high',
    },
    {
      title: 'Conduct Card Sort Exercise',
      description:
        'Run online card sort with 10 participants to validate the information architecture for the new settings section. Analyse results in Optimal Workshop.',
      durationMinutes: 120,
      priority: 'medium',
    },
  ],
};

// ── Seed function ─────────────────────────────────────────────────────────────

async function seed() {
  const uri = process.env.MONGO_URI ?? 'mongodb://localhost:27017/aips';
  console.log(`Connecting to ${uri}…`);
  await mongoose.connect(uri);
  console.log('Connected.');

  // Wipe existing seed data
  const existingUsers = await UserModel.find(
    { email: { $in: USER_DEFS.map((u) => u.email) } },
    '_id',
  );
  const existingIds = existingUsers.map((u) => u._id);
  await Promise.all([
    UserModel.deleteMany({ email: { $in: USER_DEFS.map((u) => u.email) } }),
    TaskModel.deleteMany({ userId: { $in: existingIds } }),
    DisruptionLogModel.deleteMany({ userId: { $in: existingIds } }),
  ]);

  // Create users
  const createdUsers: Array<{
    _id: Types.ObjectId;
    def: (typeof USER_DEFS)[0];
  }> = [];

  for (const def of USER_DEFS) {
    const hash = await bcrypt.hash(def.password, 10);
    const user = await UserModel.create({
      name: def.name,
      email: def.email,
      passwordHash: hash,
      workStartTime: def.workStartTime,
      workEndTime: def.workEndTime,
      notificationsEnabled: true,
    });
    createdUsers.push({ _id: user._id as Types.ObjectId, def });
    console.log(`Created user: ${def.name} (${def.email})`);
  }

  // ── Date anchors (fixed so the report screenshots are always consistent) ─────
  const TODAY     = new Date(2026, 5, 20); // June 20, 2026 (Saturday)
  const YESTERDAY = new Date(2026, 5, 19); // June 19, 2026 (Friday) ← report scenario

  const allTasks: object[] = [];
  const allDisruptions: object[] = [];

  for (let ui = 0; ui < createdUsers.length; ui++) {
    const { _id: userId, def } = createdUsers[ui];
    const templates = TASK_TEMPLATES[def.role];

    // ── 30-day history (every weekday from 30 days ago up to and including yesterday) ──
    for (let daysAgo = 30; daysAgo >= 1; daysAgo--) {
      const date = new Date(TODAY);
      date.setDate(date.getDate() - daysAgo);

      // ── Yesterday: exact Table 4.2 scenario (Sarah) / analogous data (others) ──
      if (daysAgo === 1) {
        if (def.name === 'Sarah Mitchell') {
          // After the 30-min "Life Happened" disruption at 10:00:
          //   High tasks preserved and shifted; Medium task shortened;
          //   Low task deferred; later Medium task moved earlier to fill the gap.
          allTasks.push(
            {
              userId, title: 'Submit report', priority: 'high', durationMinutes: 60,
              description:
                'Compile and submit the Q2 progress report to stakeholders. Include KPI summary, blockers, and next steps.',
              deadline:       dateOf(2026, 6, 19, 23, 59),
              scheduledStart: dateOf(2026, 6, 19, 10, 30),
              scheduledEnd:   dateOf(2026, 6, 19, 11, 30),
              status: 'complete', completedAt: dateOf(2026, 6, 19, 11, 28),
              isManualOverride: false,
              createdAt: dateOf(2026, 6, 19, 8, 0), updatedAt: dateOf(2026, 6, 19, 11, 28),
            },
            {
              userId, title: 'Team meeting', priority: 'high', durationMinutes: 60,
              description:
                'Weekly all-hands with the product and engineering team. Review sprint progress and blockers.',
              deadline:       dateOf(2026, 6, 19, 23, 59),
              scheduledStart: dateOf(2026, 6, 19, 11, 30),
              scheduledEnd:   dateOf(2026, 6, 19, 12, 30),
              status: 'complete', completedAt: dateOf(2026, 6, 19, 12, 28),
              isManualOverride: false,
              createdAt: dateOf(2026, 6, 19, 8, 0), updatedAt: dateOf(2026, 6, 19, 12, 28),
            },
            {
              // Shortened from 60 → 30 min to absorb part of the lost time
              userId, title: 'Read articles', priority: 'medium', durationMinutes: 30,
              description:
                'Read and annotate 3 industry articles on AI scheduling and productivity tools.',
              deadline:       dateOf(2026, 6, 20, 23, 59),
              scheduledStart: dateOf(2026, 6, 19, 12, 30),
              scheduledEnd:   dateOf(2026, 6, 19, 13,  0),
              status: 'complete', completedAt: dateOf(2026, 6, 19, 13, 0),
              isManualOverride: false,
              createdAt: dateOf(2026, 6, 19, 8, 0), updatedAt: dateOf(2026, 6, 19, 13, 0),
            },
            {
              // Pushed entirely to next day — scheduledStart kept for analytics deferral rate
              userId, title: 'Tidy inbox', priority: 'low', durationMinutes: 30,
              description:
                'Archive resolved email threads, unsubscribe from low-value newsletters, and flag action items.',
              deadline:       dateOf(2026, 6, 20, 23, 59),
              scheduledStart: dateOf(2026, 6, 19, 13,  0),
              scheduledEnd:   dateOf(2026, 6, 19, 13, 30),
              status: 'deferred', deferredToDate: dateOf(2026, 6, 20, 13, 0),
              isManualOverride: false,
              createdAt: dateOf(2026, 6, 19, 8, 0), updatedAt: dateOf(2026, 6, 19, 13, 5),
            },
            {
              // Moved earlier to fill the gap left by the deferred task
              userId, title: 'Plan next sprint', priority: 'medium', durationMinutes: 60,
              description:
                'Review candidate tickets for the upcoming sprint. Assign estimates and order by priority.',
              deadline:       dateOf(2026, 6, 20, 23, 59),
              scheduledStart: dateOf(2026, 6, 19, 13,  0),
              scheduledEnd:   dateOf(2026, 6, 19, 14,  0),
              status: 'complete', completedAt: dateOf(2026, 6, 19, 14, 0),
              isManualOverride: false,
              createdAt: dateOf(2026, 6, 19, 8, 0), updatedAt: dateOf(2026, 6, 19, 14, 0),
            },
          );

          // Disruption log: 30-min "Life Happened" at 10:00
          allDisruptions.push({
            userId,
            lostMinutes: 30,
            triggeredAt: dateOf(2026, 6, 19, 10, 0),
            tasksRescheduled: 3,
            tasksDeferred: 1,
          });
        } else {
          // James / Priya: yesterday data with similar completion pattern
          const yIdx = def.name === 'James Okafor' ? 10 : 5;
          let cursor = def.workStartH * 60;
          for (let t = 0; t < 4; t++) {
            const tmpl = templates[(yIdx + t) % templates.length];
            const dur = snap15(tmpl.durationMinutes);
            const placed = placeTask(YESTERDAY, dur, cursor, def.workEndH);
            if (!placed) break;
            cursor = placed.nextCursor;
            const isDeferred = t === 3;
            const status = isDeferred ? 'deferred' : 'complete';
            const completedAt = status === 'complete' ? placed.end : undefined;
            const deferredToDate = isDeferred ? TODAY : undefined;
            allTasks.push({
              userId, title: tmpl.title, description: tmpl.description,
              durationMinutes: dur, priority: tmpl.priority,
              deadline: new Date(+YESTERDAY + 86400_000),
              scheduledStart: placed.start, scheduledEnd: placed.end,
              status, completedAt, deferredToDate,
              isManualOverride: false,
              createdAt: placed.start, updatedAt: completedAt ?? placed.start,
            });
          }
          if (def.name === 'James Okafor') {
            allDisruptions.push({
              userId, lostMinutes: 45,
              triggeredAt: dateOf(2026, 6, 19, 11, 30),
              tasksRescheduled: 2, tasksDeferred: 1,
            });
          }
        }
        continue; // yesterday handled — move on
      }

      // Skip weekends for regular history
      if (date.getDay() === 0 || date.getDay() === 6) continue;

      // ── Regular historical weekday ────────────────────────────────────────────
      const taskCount = daysAgo % 2 === 0 ? 4 : 5;
      // Rotate through templates deterministically per user and per day
      const startIdx = (daysAgo * 3 + ui * 7) % templates.length;
      let cursorMin = def.workStartH * 60;

      for (let t = 0; t < taskCount; t++) {
        const tmpl = templates[(startIdx + t) % templates.length];
        const duration = snap15(tmpl.durationMinutes);
        const placed = placeTask(date, duration, cursorMin, def.workEndH);
        if (!placed) break;
        cursorMin = placed.nextCursor;

        // Deterministic status — ~68% complete, ~17% deferred, ~15% in_progress/complete
        const det = (daysAgo * 7 + t * 13 + ui * 5) % 100;
        let status: string;
        let completedAt: Date | undefined;
        let deferredToDate: Date | undefined;

        if (det < 68) {
          status = 'complete';
          completedAt = placed.end;
        } else if (det < 85) {
          status = 'deferred';
          const defer = new Date(date);
          defer.setDate(defer.getDate() + (date.getDay() === 5 ? 3 : 1));
          deferredToDate = defer;
        } else {
          // Older days: mark complete; recent days (≤7): in_progress
          status = daysAgo > 7 ? 'complete' : 'in_progress';
          if (status === 'complete') completedAt = placed.end;
        }

        const deadlineDate = new Date(date);
        deadlineDate.setDate(deadlineDate.getDate() + 1);

        allTasks.push({
          userId,
          title: tmpl.title,
          description: tmpl.description,
          durationMinutes: duration,
          priority: tmpl.priority,
          deadline: deadlineDate,
          scheduledStart: placed.start,
          scheduledEnd: placed.end,
          status,
          completedAt,
          deferredToDate,
          isManualOverride: false,
          createdAt: placed.start,
          updatedAt: completedAt ?? placed.start,
        });
      }

      // Disruption log roughly twice a week (every 3rd working day, offset per user)
      if ((daysAgo + ui) % 3 === 0) {
        const lostMins = 20 + (daysAgo % 4) * 10; // 20, 30, 40, 50 min variety
        allDisruptions.push({
          userId,
          lostMinutes: lostMins,
          triggeredAt: dateOf(
            date.getFullYear(), date.getMonth() + 1, date.getDate(),
            def.workStartH + 2, 0,
          ),
          tasksRescheduled: 2 + (daysAgo % 2),
          tasksDeferred: daysAgo % 2,
        });
      }
    }

    // ── Today (2026-06-20): pending tasks for the current session ─────────────
    let todayCursor = def.workStartH * 60;
    const todayStartIdx = (15 + ui * 4) % templates.length;

    for (let t = 0; t < 3; t++) {
      const tmpl = templates[(todayStartIdx + t) % templates.length];
      const duration = snap15(tmpl.durationMinutes);
      const placed = placeTask(TODAY, duration, todayCursor, def.workEndH);
      if (!placed) break;
      todayCursor = placed.nextCursor;

      allTasks.push({
        userId, title: tmpl.title, description: tmpl.description,
        durationMinutes: duration, priority: tmpl.priority,
        deadline: dateOf(2026, 6, 21, 23, 59),
        scheduledStart: placed.start, scheduledEnd: placed.end,
        status: t === 0 ? 'in_progress' : 'pending',
        isManualOverride: false,
        createdAt: dateOf(2026, 6, 20, def.workStartH, 0),
        updatedAt: dateOf(2026, 6, 20, def.workStartH, 0),
      });
    }

    // Sarah's deferred "Tidy inbox" also appears as a pending task today
    if (def.name === 'Sarah Mitchell') {
      allTasks.push({
        userId, title: 'Tidy inbox', priority: 'low', durationMinutes: 30,
        description:
          'Archive resolved email threads, unsubscribe from low-value newsletters, and flag action items.',
        deadline: dateOf(2026, 6, 20, 23, 59),
        scheduledStart: dateOf(2026, 6, 20, 13, 0),
        scheduledEnd:   dateOf(2026, 6, 20, 13, 30),
        status: 'pending',
        isManualOverride: false,
        createdAt: dateOf(2026, 6, 19, 13, 5),
        updatedAt: dateOf(2026, 6, 19, 13, 5),
      });
    }
  }

  // Bulk insert
  await TaskModel.insertMany(allTasks);
  console.log(`Inserted ${allTasks.length} tasks.`);

  await DisruptionLogModel.insertMany(allDisruptions);
  console.log(`Inserted ${allDisruptions.length} disruption logs.`);

  // Summary
  console.log('\n─── Seed Summary ───────────────────────────────────────');
  for (const { _id, def } of createdUsers) {
    const total      = await TaskModel.countDocuments({ userId: _id });
    const complete   = await TaskModel.countDocuments({ userId: _id, status: 'complete' });
    const deferred   = await TaskModel.countDocuments({ userId: _id, status: 'deferred' });
    const disruptions = await DisruptionLogModel.countDocuments({ userId: _id });
    console.log(`${def.name} (${def.role})`);
    console.log(`  Tasks: ${total} total  |  ${complete} complete  |  ${deferred} deferred`);
    console.log(`  Disruption logs: ${disruptions}`);
    console.log(`  Login: ${def.email} / ${def.password}`);
  }
  console.log('────────────────────────────────────────────────────────\n');

  await mongoose.disconnect();
  console.log('Done. Database connection closed.');
}

seed().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
