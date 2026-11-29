import mongoose from 'mongoose';
import { controlConnection, coreConnection, vaultConnection } from '../config/databases.js';

const { ObjectId } = mongoose.Schema.Types;
const register = (connection, name, schema) => connection.models[name] || connection.model(name, schema);

const money = {
  type: Number,
  default: 0,
  min: 0,
  set: (value) => Math.round(Number(value || 0) * 100) / 100
};

const legalConsent = {
  privacyPolicyAccepted: { type: Boolean, default: false },
  termsAccepted: { type: Boolean, default: false },
  ageConfirmed: { type: Boolean, default: false },
  legalAcceptedAt: { type: Date },
  privacyPolicyVersion: { type: String, default: '' },
  termsVersion: { type: String, default: '' }
};

const accountControl = {
  accountStatus: { type: String, enum: ['ACTIVE', 'BLOCKED', 'RESTRICTED', 'SUSPENDED'], default: 'ACTIVE' },
  blockedAt: Date,
  blockedBy: String,
  restrictedAt: Date,
  restrictedBy: String,
  restrictionData: { type: Map, of: Boolean, default: {} },
  suspendedAt: Date,
  suspendedBy: String,
  suspensionReason: String,
  suspensionUntil: Date,
  tokenVersion: { type: Number, default: 0 },
  lastLoginAt: Date,
  passwordResetRequestedAt: Date
};

// ─── User ────────────────────────────────────────────────────────────────────
const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, maxlength: 160 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 255 },
    legacyPostgresId: { type: String, unique: true, sparse: true, select: false },
    dateOfBirth: { type: Date },
    governmentIdFile: String,
    idVerificationStatus: { type: String, default: 'pending' },
    role: { type: String, default: 'user' },
    ...legalConsent,
    ...accountControl
  },
  { timestamps: true }
);
userSchema.index({ accountStatus: 1, createdAt: -1 });
const UserModel = register(coreConnection, 'User', userSchema);

// ─── Company ─────────────────────────────────────────────────────────────────
const companySchema = new mongoose.Schema(
  {
    name: { type: String, required: true, maxlength: 180 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 255 },
    legacyPostgresId: { type: String, unique: true, sparse: true, select: false },
    verificationFile: String,
    profile: String,
    status: { type: String, default: 'pending' },
    role: { type: String, default: 'company' },
    ...legalConsent,
    ...accountControl
  },
  { timestamps: true }
);
companySchema.index({ accountStatus: 1, createdAt: -1 });
const CompanyModel = register(controlConnection, 'Company', companySchema);

const credentialSchema = new mongoose.Schema({
  accountType: { type: String, enum: ['user', 'company'], required: true },
  accountId: { type: ObjectId, required: true },
  normalizedEmail: { type: String, required: true, lowercase: true, trim: true, maxlength: 255 },
  passwordHash: { type: String, select: false },
  googleSubject: { type: String, select: false }
}, { timestamps: true });
credentialSchema.index({ normalizedEmail: 1 }, { unique: true });
credentialSchema.index({ accountType: 1, accountId: 1 }, { unique: true });
credentialSchema.index({ googleSubject: 1 }, { unique: true, sparse: true });

// ─── Project ──────────────────────────────────────────────────────────────────
const projectSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: CompanyModel, required: true, index: true },
    title: { type: String, required: true, maxlength: 180 },
    description: String,
    difficulty: { type: String, enum: ['easy', 'medium', 'hard'], required: true },
    coinReward: { type: Number, default: 0, min: 0, validate: Number.isInteger },
    budgetInr: money,
    rewardPoolInr: money,
    bonusInr: money,
    paymentInr: money,
    status: { type: String, enum: ['open', 'closed', 'draft'], default: 'open' },
    legacyPostgresId: { type: String, unique: true, sparse: true, select: false }
  },
  { timestamps: true }
);
projectSchema.index({ status: 1, createdAt: -1 });
const ProjectModel = register(coreConnection, 'Project', projectSchema);

// ─── Submission ───────────────────────────────────────────────────────────────
const submissionSchema = new mongoose.Schema(
  {
    projectId: { type: ObjectId, ref: ProjectModel, required: true, index: true },
    userId: { type: ObjectId, ref: UserModel, required: true, index: true },
    fileUrl: String,
    status: { type: String, enum: ['submitted', 'approved', 'rejected'], default: 'submitted' },
    feedback: String,
    feedbackScore: { type: Number, default: 0 },
    starRating: { type: Number, default: 0, min: 0, max: 5 },
    submittedAt: { type: Date, default: Date.now },
    reviewedAt: Date
  },
  { timestamps: true }
);
submissionSchema.index({ projectId: 1, userId: 1 }, { unique: true });
submissionSchema.index({ status: 1, reviewedAt: -1 });

// ─── Ranking ─────────────────────────────────────────────────────────────────
const rankingSchema = new mongoose.Schema(
  {
    userId: { type: ObjectId, ref: 'User', required: true },
    month: { type: Date, required: true },
    projectsCompleted: { type: Number, default: 0 },
    feedbackScore: { type: Number, default: 0 },
    starRating: { type: Number, default: 0 },
    difficultyScore: { type: Number, default: 0 },
    totalScore: { type: Number, default: 0, min: 0 },
    badge: { type: String, default: 'Bronze' }
  },
  { timestamps: true }
);
rankingSchema.index({ userId: 1, month: 1 }, { unique: true });
rankingSchema.index({ month: 1, totalScore: -1 });

// ─── Wallet ──────────────────────────────────────────────────────────────────
const walletSchema = new mongoose.Schema(
  {
    userId: { type: ObjectId, ref: UserModel, unique: true, sparse: true },
    companyId: { type: ObjectId, ref: CompanyModel, unique: true, sparse: true },
    coinBalance: { type: Number, default: 0, min: 0, validate: Number.isInteger },
    // Monetary balances are stored in paise. Controllers expose INR decimals to the existing client API.
    inrBalancePaise: { type: Number, default: 0, min: 0, validate: Number.isInteger },
    pendingInrBalancePaise: { type: Number, default: 0, min: 0, validate: Number.isInteger },
    operationLock: {
      operationId: { type: ObjectId },
      token: { type: String, select: false },
      expiresAt: Date
    },
    lastAppliedOperationId: { type: ObjectId, select: false },
    legacyPostgresId: { type: String, unique: true, sparse: true, select: false }
  },
  { timestamps: true }
);
walletSchema.pre('validate', function requireWalletOwner() {
  if (!this.userId && !this.companyId) {
    throw new Error('A wallet requires a user or company owner');
  }
});

// ─── Transaction ─────────────────────────────────────────────────────────────
const transactionSchema = new mongoose.Schema(
  {
    userId: { type: ObjectId, ref: UserModel, index: true },
    companyId: { type: ObjectId, ref: CompanyModel, index: true },
    type: { type: String, required: true },
    coinAmount: { type: Number, default: 0, min: 0, validate: Number.isInteger },
    inrAmountPaise: { type: Number, default: 0, min: 0, validate: Number.isInteger },
    provider: { type: String, default: 'paypal' },
    providerReference: { type: String, unique: true, sparse: true },
    idempotencyKey: { type: String, unique: true, sparse: true, select: false },
    walletAppliedAt: Date,
    walletOperationId: { type: ObjectId },
    walletReconciliationBlocked: { type: Boolean, default: false },
    failureCode: { type: String, maxlength: 80 },
    status: { type: String, enum: ['pending', 'processing', 'completed', 'failed', 'cancelled'], default: 'pending' },
    legacyPostgresId: { type: String, unique: true, sparse: true, select: false }
  },
  { timestamps: true }
);
transactionSchema.index({ userId: 1, createdAt: -1 });
transactionSchema.index({ status: 1, createdAt: -1 });

const walletOperationSchema = new mongoose.Schema({
  transactionId: { type: ObjectId, required: true, unique: true },
  idempotencyKey: { type: String, required: true, unique: true, select: false },
  walletId: { type: ObjectId, required: true, index: true },
  ownerId: { type: ObjectId, required: true },
  coinDelta: { type: Number, required: true, validate: Number.isSafeInteger },
  pendingInrBalancePaiseDelta: { type: Number, required: true, validate: Number.isSafeInteger },
  status: { type: String, enum: ['pending', 'applied', 'failed'], default: 'pending', index: true },
  appliedAt: Date,
  failureCode: String
}, { timestamps: true });

// ─── Notification ─────────────────────────────────────────────────────────────
const notificationSchema = new mongoose.Schema(
  {
    type: { type: String, enum: ['broadcast', 'individual'], default: 'individual', index: true },
    userId: { type: ObjectId, ref: UserModel },
    companyId: { type: ObjectId, ref: CompanyModel },
    recipientId: { type: ObjectId },
    recipientRole: { type: String, enum: ['user', 'company'] },
    audienceRoles: [{ type: String, enum: ['user', 'company'] }],
    adminId: String,
    senderAdminId: String,
    title: { type: String, required: true, maxlength: 180 },
    body: { type: String, maxlength: 10000 },
    category: { type: String, default: 'general', maxlength: 80 },
    priority: { type: String, enum: ['low', 'normal', 'high', 'urgent'], default: 'normal' },
    isRead: { type: Boolean, default: false },
    viewedAt: Date,
    expiresAt: Date,
    deletedAt: Date
  },
  { timestamps: true }
);
notificationSchema.index({ userId: 1, isRead: 1, createdAt: -1 });
notificationSchema.index({ companyId: 1, isRead: 1, createdAt: -1 });
notificationSchema.index({ recipientRole: 1, recipientId: 1, createdAt: -1 });
notificationSchema.index({ type: 1, audienceRoles: 1, expiresAt: 1, createdAt: -1 });
notificationSchema.index({ expiresAt: 1 });

const notificationReceiptSchema = new mongoose.Schema(
  {
    notificationId: { type: ObjectId, ref: 'Notification', required: true },
    recipientId: { type: ObjectId, required: true },
    recipientRole: { type: String, enum: ['user', 'company'], required: true },
    viewedAt: { type: Date, required: true, default: Date.now }
  },
  { timestamps: true }
);
notificationReceiptSchema.index({ notificationId: 1, recipientRole: 1, recipientId: 1 }, { unique: true });
notificationReceiptSchema.index({ recipientRole: 1, recipientId: 1, viewedAt: -1 });

const adminSessionSchema = new mongoose.Schema(
  {
    sessionIdHash: { type: String, required: true, unique: true, select: false },
    deviceId: { type: ObjectId, required: true, index: true },
    username: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    revokedAt: Date
  },
  { timestamps: true }
);
adminSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
adminSessionSchema.index({ deviceId: 1, revokedAt: 1, expiresAt: 1 });

const adminDeviceSchema = new mongoose.Schema(
  {
    adminKey: { type: String, required: true, default: 'env-admin' },
    slot: { type: Number, required: true, min: 0, max: 2 },
    deviceTokenHash: { type: String, required: true, unique: true, select: false },
    name: { type: String, required: true, maxlength: 160 },
    browser: { type: String, required: true, maxlength: 80 },
    operatingSystem: { type: String, required: true, maxlength: 80 },
    userAgentHash: { type: String, required: true, select: false },
    status: { type: String, enum: ['active', 'revoked'], default: 'active', index: true },
    registeredAt: { type: Date, required: true, default: Date.now },
    lastActiveAt: { type: Date, required: true, default: Date.now },
    revokedAt: Date,
    revokedBy: String
  },
  { timestamps: true }
);
adminDeviceSchema.index(
  { adminKey: 1, slot: 1 },
  { unique: true, partialFilterExpression: { status: 'active' }, name: 'uniq_active_admin_device_slot' }
);
adminDeviceSchema.index({ adminKey: 1, status: 1, registeredAt: -1 });
adminDeviceSchema.index({ adminKey: 1, registeredAt: -1 });

const adminSecurityEventSchema = new mongoose.Schema(
  {
    adminId: { type: String, required: true },
    type: { type: String, enum: ['device_registered', 'device_revoked', 'device_recovery'], required: true },
    deviceId: { type: ObjectId },
    deviceName: { type: String, maxlength: 160 },
    browser: { type: String, maxlength: 80 },
    operatingSystem: { type: String, maxlength: 80 },
    message: { type: String, required: true, maxlength: 240 }
  },
  { timestamps: true }
);
adminSecurityEventSchema.index({ adminId: 1, createdAt: -1 });

// ─── AdminAuditLog ────────────────────────────────────────────────────────────
const auditLogSchema = new mongoose.Schema(
  {
    adminId: { type: String, required: true },
    targetId: { type: ObjectId, required: true },
    targetType: { type: String, required: true },
    action: { type: String, required: true },
    reason: String,
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} }
  },
  { timestamps: true }
);
auditLogSchema.index({ targetType: 1, targetId: 1, createdAt: -1 });

// ─── PasswordResetRequest ─────────────────────────────────────────────────────
const passwordResetSchema = new mongoose.Schema(
  {
    targetId: { type: ObjectId, required: true },
    targetType: { type: String, required: true },
    requestedBy: { type: String, required: true },
    tokenHash: String,
    expiresAt: { type: Date, required: true },
    usedAt: Date
  },
  { timestamps: true }
);
passwordResetSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const emailVerificationChallengeSchema = new mongoose.Schema(
  {
    emailHash: { type: String, required: true, unique: true, select: false },
    sessionHash: { type: String, required: true, unique: true, select: false },
    otpHash: { type: String, select: false },
    codeCreatedAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
    resendAfter: { type: Date, required: true },
    attempts: { type: Number, default: 0, min: 0, max: 5 },
    sendCount: { type: Number, default: 1, min: 1 },
    windowStartedAt: { type: Date, required: true },
    verifiedAt: Date,
    consumedAt: Date,
    purgeAt: { type: Date, required: true }
  },
  { timestamps: true }
);
emailVerificationChallengeSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

const googlePendingRegistrationSchema = new mongoose.Schema({
  pendingIdHash: { type: String, required: true, unique: true, select: false },
  name: { type: String, required: true, maxlength: 160, select: false },
  email: { type: String, required: true, lowercase: true, trim: true, maxlength: 255, select: false },
  googleSubject: { type: String, required: true, select: false },
  expiresAt: { type: Date, required: true }
}, { timestamps: true });
googlePendingRegistrationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const User = UserModel;
export const Company = CompanyModel;
export const Project = register(coreConnection, 'Project', projectSchema);
export const Submission = register(coreConnection, 'Submission', submissionSchema);
export const Ranking = register(coreConnection, 'Ranking', rankingSchema);
export const Wallet = register(coreConnection, 'Wallet', walletSchema);
export const WalletOperation = register(coreConnection, 'WalletOperation', walletOperationSchema);
export const Notification = register(coreConnection, 'Notification', notificationSchema);
export const NotificationReceipt = register(coreConnection, 'NotificationReceipt', notificationReceiptSchema);

export const Transaction = register(vaultConnection, 'Transaction', transactionSchema);
export const PasswordReset = register(vaultConnection, 'PasswordReset', passwordResetSchema);
export const EmailVerificationChallenge = register(vaultConnection, 'EmailVerificationChallenge', emailVerificationChallengeSchema);
export const GooglePendingRegistration = register(vaultConnection, 'GooglePendingRegistration', googlePendingRegistrationSchema);
export const AdminSession = register(vaultConnection, 'AdminSession', adminSessionSchema);
export const AdminDevice = register(vaultConnection, 'AdminDevice', adminDeviceSchema);
export const AdminSecurityEvent = register(vaultConnection, 'AdminSecurityEvent', adminSecurityEventSchema);
export const Credential = register(vaultConnection, 'Credential', credentialSchema);
export const AuditLog = register(controlConnection, 'AuditLog', auditLogSchema);

export const modelRegistry = Object.freeze({
  core: { User, Project, Submission, Ranking, Wallet, WalletOperation, Notification, NotificationReceipt },
  control: { Company, AuditLog },
  vault: { Credential, Transaction, PasswordReset, EmailVerificationChallenge, GooglePendingRegistration, AdminSession, AdminDevice, AdminSecurityEvent }
});
