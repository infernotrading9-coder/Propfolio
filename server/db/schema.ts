import { pgTable, text, timestamp, integer, boolean, decimal, uuid, jsonb, serial, numeric } from 'drizzle-orm/pg-core';
import { relations } from 'drizzle-orm';

// Users table (matches existing structure)
export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull().unique(),
  name: text('name'),
  emailVerified: timestamp('email_verified'),
  hashedPassword: text('hashed_password'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// Prop firms table (matches existing structure)
export const firms = pgTable('firms', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id).notNull(),
  name: text('name').notNull(),
  firmType: text('firm_type'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// Sessions table for DB-backed auth
export const sessions = pgTable('sessions', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id).notNull(),
  // store a hashed token (sha256) to avoid plain token in DB
  sessionToken: text('session_token').notNull().unique(),
  expiresAt: timestamp('expires_at').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// Subscriptions table (matches existing structure)
export const subscriptions = pgTable('subscriptions', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id).notNull().unique(),
  stripeCustomerId: text('stripe_customer_id'),
  stripeSubscriptionId: text('stripe_subscription_id'),
  stripePriceId: text('stripe_price_id'),
  status: text('status').notNull(), // 'active', 'canceled', 'incomplete', 'past_due', 'unpaid'
  plan: text('plan').notNull().default('free'), // 'free', 'pro', 'elite'
  currentPeriodStart: timestamp('current_period_start'),
  currentPeriodEnd: timestamp('current_period_end'),
  cancelAtPeriodEnd: boolean('cancel_at_period_end').default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// Challenges table (matches existing structure)
export const challenges = pgTable('challenges', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id).notNull(),
  firmId: uuid('firm_id').references(() => firms.id).notNull(),
  brokerName: text('broker_name').notNull(),
  purchaseGroupId: text('purchase_group_id'),
  purchaseGroupLabel: text('purchase_group_label'),
  purchaseGroupSize: integer('purchase_group_size'),
  purchaseGroupIndex: integer('purchase_group_index'),
  accountSize: integer('account_size').notNull(),
  startDate: text('start_date').notNull(), // YYYY-MM-DD format
  cost: decimal('cost', { precision: 10, scale: 2 }).notNull(),
  initialCost: decimal('initial_cost', { precision: 10, scale: 2 }).default('0').notNull(),
  hasActivationFee: boolean('has_activation_fee').default(false).notNull(),
  activationFeeAmount: decimal('activation_fee_amount', { precision: 10, scale: 2 }),
  strategy: text('strategy'),
  firmType: text('firm_type'),
  evalType: text('eval_type'),
  liveAccount: boolean('live_account').default(false),
  totalPhases: integer('total_phases').default(3).notNull(),
  phase1Completed: boolean('phase1_completed').default(false),
  phase1CompletedAt: timestamp('phase1_completed_at'),
  phase2Completed: boolean('phase2_completed').default(false),
  phase2CompletedAt: timestamp('phase2_completed_at'),
  phase3Completed: boolean('phase3_completed').default(false),
  phase3CompletedAt: timestamp('phase3_completed_at'),
  status: text('status').default('active'), // 'active', 'passed', 'failed'
  highestMilestone: text('highest_milestone'), // purchased, phase1_passed, funded, payout_received, failed_after_payout
  outcomeType: text('outcome_type'), // active, failed_pre_phase, payout_then_failed, funded_active, etc.
  failureReason: text('failure_reason'), // rule_break, max_drawdown, daily_loss, tilt_revenge, etc.
  failureDate: text('failure_date'), // YYYY-MM-DD
  lifecycleNotes: text('lifecycle_notes'),
  accountLast4: text('account_last4'), // last 4 digits of account number

  // ── The interconnect (Sep 2026) ────────────────────────────────────────────
  // account_id makes challenges ↔ trading_accounts a real 1:1 relationship
  // (UNIQUE index in the DB). Before this the two tables were joined only by a
  // nullable text last4, which is why the Dashboard and Accounts tab disagreed.
  accountId: uuid('account_id').references(() => tradingAccounts.id, { onDelete: 'cascade' }),

  // Single lifecycle vocabulary every surface reads. Replaces inferring state
  // from phase1_completed, which counted any passed eval as a funded account.
  //   eval_active | eval_passed | eval_failed
  //   funded_active | funded_failed
  //   live_active | live_failed
  lifecycle: text('lifecycle'),

  // Links a funded challenge back to the eval that produced it.
  sourceChallengeId: uuid('source_challenge_id'),

  // Payout count gates the funded → live promotion (>= 5 required). Enforced by
  // a Postgres CHECK, not just here.
  payoutCount: integer('payout_count').default(0).notNull(),
  wentLiveAt: timestamp('went_live_at'),

  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// Payouts table for withdrawn funds
export const payouts = pgTable('payouts', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id).notNull(),
  challengeId: uuid('challenge_id').references(() => challenges.id).notNull(),
  amount: decimal('amount', { precision: 12, scale: 2 }).notNull(),
  date: text('date').notNull(), // store as YYYY-MM-DD string
  description: text('description'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// Trading accounts table (migrated from Focus Hub blobs)
export const tradingSessionLimits = pgTable('trading_session_limits', {
  userId: text('user_id').notNull(),
  maxEvalLoss: integer('max_eval_loss').default(2),
  maxFundedLoss: integer('max_funded_loss').default(1),
  maxLiveLoss: integer('max_live_loss').default(0),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const tradingModeState = pgTable('trading_mode_state', {
  userId: text('user_id').notNull(),
  score: integer('score').default(50),
  mode: text('mode').default('defensive'),
  evalCount: integer('eval_count').default(0),
  fundedCount: integer('funded_count').default(0),
  liveCount: integer('live_count').default(0),
  cashOnHand: decimal('cash_on_hand', { precision: 12, scale: 2 }).default('0'),
  totalDebt: decimal('total_debt', { precision: 12, scale: 2 }).default('0'),
  maxEvalLoss: integer('max_eval_loss').default(2),
  maxFundedLoss: integer('max_funded_loss').default(1),
  maxLiveLoss: integer('max_live_loss').default(0),
  notes: text('notes'),
  // Cockpit-specific state
  cockpitState: text('cockpit_state').default('pre_trade'),
  currentStrategy: text('current_strategy'),
  strategyAttempts: integer('strategy_attempts').default(0),
  lastStrategyTime: timestamp('last_strategy_time'),
  freshSetup: boolean('fresh_setup').default(true),
  lastVoiceKey: text('last_voice_key'),
  updatedAt: timestamp('updated_at').defaultNow(),
});

// ─── Strategy press log (Group Leader bot reads this to link trades) ──────
export const strategyLog = pgTable('strategy_log', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: text('user_id').notNull(),
  strategy: text('strategy').notNull(),
  attempt: integer('attempt').default(1),
  setupTf: text('setup_tf'), // e.g. "1m", "15m"
  entryTf: text('entry_tf'),
  slPlacement: text('sl_placement'), // "below_entry", "below_setup", "wide", "hard", "mental"
  variant: text('variant'), // free-text variant notes
  result: text('result').default('pending'), // "win" | "loss" | "even" | "pending"
  state: text('state').default('pre_trade'),
  createdAt: timestamp('created_at').defaultNow(),
});

// ─── Strategy prompt options (Ticksensei manages this, cockpit reads it) ──
export const strategyPromptOptions = pgTable('strategy_prompt_options', {
  id: serial('id').primaryKey(),
  field: text('field').notNull(), // "setup_tf" | "entry_tf" | "sl_placement"
  value: text('value').notNull(),
  label: text('label'),
  sortOrder: integer('sort_order').default(0),
});

// ─── Prop firm trades (linked to trading accounts / copy groups) ─────────
export const propTrades = pgTable('prop_trades', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id).notNull(),
  accountId: text('account_id'), // linked trading account
  groupId: text('group_id'),     // copy trade group
  phase: text('phase').default('eval'), // 'eval' | 'funded' | 'live'
  broker: text('broker').default('NinjaTrader'),
  instrument: text('instrument').notNull(),
  action: text('action').notNull(), // 'buy' | 'sell'
  quantity: integer('quantity').notNull(),
  entryPrice: decimal('entry_price', { precision: 12, scale: 2 }),
  exitPrice: decimal('exit_price', { precision: 12, scale: 2 }),
  pnl: decimal('pnl', { precision: 12, scale: 2 }),
  riskReward: decimal('risk_reward', { precision: 5, scale: 2 }),
  entryDate: timestamp('entry_date').defaultNow(),
  exitDate: timestamp('exit_date'),
  strategy: text('strategy'),
  setupTf: text('setup_tf'),
  entryTf: text('entry_tf'),
  slPlacement: text('sl_placement'),
  variant: text('variant'),
  slType: text('sl_type'),
  tpMethod: text('tp_method'),
  tryCounter: integer('try_counter'),
  stuckToSize: text('stuck_to_size').default('yes'),
  /** What the cockpit actually knows when a trade closes. P&L is the bot's job. */
  outcome: text('outcome'), // 'win' | 'loss' | 'even'
  /** 'estimated' = derived from riskPerTrade in the cockpit; 'actual' = bot-backfilled. */
  pnlSource: text('pnl_source'),
  /** Planned vs realised scale-outs: [{ r, pct, actualR }]. The blended realised
   *  multiple also lands in risk_reward — that stays the analysis axis. */
  exits: jsonb('exits'),
  /** Multi-select confluences (RSI divergence, MACD divergence, …). An array
   *  because a setup can genuinely have more than one. */
  confluences: jsonb('confluences'),
  /** Hard vs mental — a different axis from WHERE the stop sits. */
  slStyle: text('sl_style'),
  /** ATR offset: multiplier (0.1–1.0) and the TF whose ATR it was read from.
   *  The TF is AUTO-derived from entry_tf but recorded, because "0.5 ATR" is
   *  meaningless later without knowing which chart it came from. */
  slAtrMult: numeric('sl_atr_mult'),
  slAtrTf: text('sl_atr_tf'),
  notes: text('notes'),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const tradingModeRules = pgTable('trading_mode_rules', {
  id: serial('id').primaryKey(),
  userId: text('user_id').notNull(),
  mode: text('mode').notNull(),
  ruleText: text('rule_text').notNull(),
  sortOrder: integer('sort_order').default(0),
  createdAt: timestamp('created_at').defaultNow(),
});

export const tradingAccounts = pgTable('trading_accounts', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id).notNull(),
  name: text('name').notNull(), // e.g. "Acct 0006"
  firm: text('firm').notNull(), // e.g. "Tradify", "Apex"
  accountNumberLast4: text('account_number_last4'), // last 4 digits
  // What the UI shows and the bot accepts. Unique among ACTIVE accounts, so two
  // accounts sharing a last4 (Daniel holds two Lucid Daily "0001"s with
  // different daily-loss rules) become 0001-A / 0001-B instead of silently
  // resolving to whichever was created first.
  displayLabel: text('display_label'),
  /**
   * Optional short handle Daniel can set ("LUCD", "ALPH"). Takes precedence
   * over displayLabel when referring to an account, so two accounts whose
   * numbers both end 0001 are never ambiguous to him or the bot.
   * Unique among active accounts, case-insensitive.
   */
  nickname: text('nickname'),
  /**
   * First 4 characters of the real account number. Text, not numeric — account
   * numbers are often alphanumeric. Combined with the last 4 this makes a
   * unique handle ("APEX-0001"), which is why Daniel supplies both.
   */
  accountFirst4: text('account_first4'),
  accountSize: decimal('account_size', { precision: 12, scale: 2 }).notNull().default('0'),
  balance: decimal('balance', { precision: 12, scale: 2 }).notNull().default('0'),
  drawdownUsed: decimal('drawdown_used', { precision: 12, scale: 2 }).notNull().default('0'),
  highWaterMark: decimal('high_water_mark', { precision: 12, scale: 2 }).notNull().default('0'),
  maxDrawdown: decimal('max_drawdown', { precision: 12, scale: 2 }).default('0'),
  dailyDrawdown: decimal('daily_drawdown', { precision: 12, scale: 2 }).default('0'),
  lockedFloor: decimal('locked_floor', { precision: 12, scale: 2 }), // optional: max-DD floor frozen at a fixed level
  // ─── Session-aware drawdown model (Aug 25 2026) ───────────────────────────
  // The trading day rolls at 17:00 America/New_York. Max DD must NOT trail on
  // intraday profit — it tracks the HWM as of the last settle. Daily DD room is
  // measured from the balance at that same settle.
  dayStartBalance: decimal('day_start_balance', { precision: 12, scale: 2 }),
  settledHighWaterMark: decimal('settled_high_water_mark', { precision: 12, scale: 2 }),
  lastSettledAt: timestamp('last_settled_at'),
  floorLockLevel: decimal('floor_lock_level', { precision: 12, scale: 2 }), // trailing floor stops here (default size + 100)
  // ─── Green days / payout cycle (Oct 2026) ─────────────────────────────────
  // A STORED fact, not a derived one. Trade logging was switched off Sep 27
  // 2026, so deriving green days from the `trades` table reads a history that
  // simply stops — LFF0-0002 showed 2/5 while Daniel was at 4/5. The count is
  // confirmed by Daniel and recorded here.
  //
  // The requirement RESETS after every approved payout, so the count is
  // meaningless without the cycle anchor it belongs to.
  greenDays: integer('green_days'),
  greenDaysCycleStartedAt: timestamp('green_days_cycle_started_at', { withTimezone: true }),
  /** Who last set it: 'daniel' (reported) or 'trades' (derived fallback). */
  greenDaysSource: text('green_days_source'),
  evalType: text('eval_type'), // product variant: Builder, Flex, Daily, Rapid, Zero...
  // 'futures' | 'cfd' | 'perps'. Only the MARKET, and the default source of breach severity:
  // futures = soft (locked out until the limit resets, account survives), cfd/forex = hard
  // (account gone). 'perps' (perpetual futures, e.g. Vest Markets 1-step/2-step) is its own
  // market because it is neither — see `dailyBreach` for how severe a breach actually is.
  firmType: text('firm_type'),
  /**
   * 'soft' | 'hard' | null. What a DAILY drawdown breach DOES to this account, when that
   * differs from the market type's default.
   *
   * `null` (default) DERIVES it: futures/perps = soft, cfd/forex = hard.
   *
   * Why its own field rather than more type values: the MARKET and the SEVERITY of a breach
   * are independent facts. Vest announced on Nov 23 2026 that daily DD on their perps accounts
   * becomes a SOFT breach — which only looks like a contradiction if you assume the market
   * decides the consequence.
   */
  dailyBreach: text('daily_breach'),
  riskPerTrade: decimal('risk_per_trade', { precision: 12, scale: 2 }).default('0'),
  rules: text('rules').array(), // array of rule strings
  notes: text('notes'),
  status: text('status').default('active'), // 'active', 'paused', 'failed', 'passed'
  phase: text('phase').default('challenge'), // 'challenge', 'funded', 'live'
  platform: text('platform'),
  groupName: text('group_name'),
  copyTradeGroup: text('copy_trade_group'),
  doneForDay: boolean('done_for_day').default(false),
  sortOrder: integer('sort_order').default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// Trades table REMOVED (Oct 2026) — Daniel does not log trades. Balances move
// via `set-balance`, and daily P&L is recorded in `account_daily_pnl`
// (raw SQL; see stateService.recordDailyRollover). The physical table was
// dropped after its day history was backfilled.

// Calendar accounts — rule-tracking calendars linked to challenges/phases
export const calendarAccounts = pgTable('calendar_accounts', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id).notNull(),
  name: text('name').notNull(), // e.g. "Tradify - Challenge #1 - Phase 1"
  challengeId: uuid('challenge_id'), // optional link to challenges table
  isActive: boolean('is_active').default(true).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// Calendar entries — daily rule compliance per calendar account
export const calendarEntries = pgTable('calendar_entries', {
  id: uuid('id').primaryKey().defaultRandom(),
  calendarAccountId: uuid('calendar_account_id').references(() => calendarAccounts.id).notNull(),
  date: text('date').notNull(), // YYYY-MM-DD
  followedRules: boolean('followed_rules'), // true = followed, false = broken, null = no trade
  ruleCompliance: text('rule_compliance'), // JSON string: { ruleId: true/false }
  balanceSnapshot: decimal('balance_snapshot', { precision: 12, scale: 2 }), // account balance at end of session
  pnlSnapshot: decimal('pnl_snapshot', { precision: 12, scale: 2 }), // day P&L at end of session
  notes: text('notes'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// Daily account ordering - which accounts to trade first each day
export const accountDailyOrder = pgTable('account_daily_order', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id).notNull(),
  orderDate: text('order_date').notNull(), // YYYY-MM-DD
  orderedAccountIds: text('ordered_account_ids').array().notNull(), // array of trading_accounts IDs in priority order
  notes: text('notes'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// User state table for storing user preferences
export const userState = pgTable('user_state', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id).notNull().unique(),
  selectedFirmId: uuid('selected_firm_id').references(() => firms.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// Relations
export const usersRelations = relations(users, ({ many, one }) => ({
  firms: many(firms),
  challenges: many(challenges),
  subscription: one(subscriptions),
  userState: one(userState),
}));

export const firmsRelations = relations(firms, ({ one, many }) => ({
  user: one(users, { fields: [firms.userId], references: [users.id] }),
  challenges: many(challenges),
}));

export const challengesRelations = relations(challenges, ({ one }) => ({
  user: one(users, { fields: [challenges.userId], references: [users.id] }),
  firm: one(firms, { fields: [challenges.firmId], references: [firms.id] }),
}));

export const payoutsRelations = relations(payouts, ({ one }) => ({
  user: one(users, { fields: [payouts.userId], references: [users.id] }),
  challenge: one(challenges, { fields: [payouts.challengeId], references: [challenges.id] }),
}));

export const sessionsRelations = relations(sessions, ({ one }) => ({
  user: one(users, { fields: [sessions.userId], references: [users.id] }),
}));

export const subscriptionsRelations = relations(subscriptions, ({ one }) => ({
  user: one(users, { fields: [subscriptions.userId], references: [users.id] }),
}));

export const userStateRelations = relations(userState, ({ one }) => ({
  user: one(users, { fields: [userState.userId], references: [users.id] }),
  selectedFirm: one(firms, { fields: [userState.selectedFirmId], references: [firms.id] }),
}));

// Budget transactions table (migrated from BudgetFlow localStorage)
export const budgetTransactions = pgTable('budget_transactions', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id).notNull(),
  date: text('date'), // YYYY-MM-DD
  description: text('description'),
  amount: decimal('amount', { precision: 10, scale: 2 }),
  category: text('category'),
  subcategory: text('subcategory'),
  accountName: text('account_name'),
  type: text('type'), // 'income' | 'expense' | 'transfer' | 'adjustment'
  expenseGroup: text('expense_group').default('living'), // 'living' | 'trading'
  excluded: boolean('excluded').default(false),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

// Budget accounts table (migrated from BudgetFlow localStorage)
export const budgetAccounts = pgTable('budget_accounts', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id).notNull(),
  name: text('name'),
  balance: decimal('balance', { precision: 10, scale: 2 }).default('0'),
  type: text('type').default('checking'),
  debt: boolean('debt').default(false),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

// Full BudgetFlow state as JSONB (one row per user)
export const budgetState = pgTable('budget_state', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id).notNull().unique(),
  state: jsonb('state').notNull().default({}),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

// ─── Personal trades (NinjaTrader / non-prop-firm) ──────────────────────────
export const personalTrades = pgTable('personal_trades', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id).notNull(),
  broker: text('broker').default('NinjaTrader'),
  instrument: text('instrument'),        // e.g. "NQ", "ES", "CL"
  direction: text('direction'),            // 'long' or 'short'
  entryPrice: decimal('entry_price', { precision: 12, scale: 4 }),
  exitPrice: decimal('exit_price', { precision: 12, scale: 4 }),
  quantity: decimal('quantity', { precision: 12, scale: 4 }),
  amount: decimal('amount', { precision: 12, scale: 2 }).notNull(), // P&L in dollars (signed)
  result: text('result').notNull(),        // 'win' or 'loss'
  fees: decimal('fees', { precision: 10, scale: 2 }).default('0'),
  riskReward: decimal('risk_reward', { precision: 6, scale: 2 }), // e.g. 2.5 = 2.5R
  marginCallFees: decimal('margin_call_fees', { precision: 10, scale: 2 }).default('0'), // liquidation fee amount, 0 = no margin call
  notes: text('notes'),
  strategy: text('strategy'),              // named strategy (free-text, tag-style)
  slType: text('sl_type'),                 // 'mental' | 'hard'
  tpMethod: text('tp_method'),             // 'market' | 'limit'
  tryCounter: integer('try_counter'),       // 1-5 how many attempts before giving up
  stuckToSize: text('stuck_to_size'),      // 'yes' | 'no'
  tradeDate: timestamp('trade_date').defaultNow().notNull(),
  externalId: text('external_id'),          // NinjaTrader order ID for dedup
  accountName: text('account_name').default('NinjaTrader'), // 'NinjaTrader' | 'Crypto' | custom
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// ─── Personal account balance (NinjaTrader live balance) ───────────────────
// One row per user, updated by the trade monitor bot from Tradovate account data.
export const personalAccountBalance = pgTable('personal_account_balance', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id).notNull().unique(),
  balance: decimal('balance', { precision: 12, scale: 2 }).notNull(),
  /**
   * The HIGHEST this account has ever held — the "best ever" record the coin
   * tower draws its gold line at.
   *
   * Kept as a column rather than reconstructed from the trade ledger, because a
   * ledger walk only sees TRADES: a deposit gets smeared backwards as if it had
   * been earned, which quietly understates the peak. Bumped only by the balance
   * feed (see `db-personal-trades` update-balance), so it can only ever rise.
   * Nullable: a row that has not had a balance pushed since 70 ran has no record
   * yet, and the UI simply draws no line.
   */
  peakBalance: decimal('peak_balance', { precision: 12, scale: 2 }),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// ─── Diary / plan notes ────────────────────────────────────────────────────
// Daniel's planning board: short / mid / long-term, plus a standing daily
// checklist. A note with `parentId` set is a STEP toward the note it points at,
// so a long-term goal holds mid-term steps which hold daily tasks — ticking a
// step rolls progress up the chain.
//
// ─── Daily agenda — Whispersonalbot pushes this from Obsidian ──────────
export const dailyAgenda = pgTable('daily_agenda', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: text('user_id').notNull(),
  date: text('date').notNull(), // YYYY-MM-DD
  entries: text('entries').notNull(), // JSON array: [{title, startTime, endTime, category, icon}]
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

// ─── Life calendar — Daniel's own month view (events + todos) ──────────────
// THREE calendar-ish things exist and they must not be conflated:
//   - `calendar_entries` — the TRADING rule calendar (per trading account, followed-rules ticks)
//   - `daily_agenda`     — the day-by-day agenda Whispersonalbot PUSHES from Obsidian
//   - `life_calendar_items` (this one) — Daniel's OWN calendar: events he can drag
//     between days and todos he can tick off. Owned by the Life tab only.
// Kept in its own table so an Obsidian re-push of `daily_agenda` can never wipe
// items he created by hand (that endpoint replaces a whole date's entries).
export const lifeCalendarItems = pgTable('life_calendar_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: text('user_id').notNull(),
  kind: text('kind').notNull(), // 'event' | 'todo'
  title: text('title').notNull(),
  notes: text('notes'),
  date: text('date').notNull(), // YYYY-MM-DD, LOCAL day (do not store a timestamptz)
  startTime: text('start_time'), // 'HH:MM' 24h. null = all-day (and always null for todos)
  endTime: text('end_time'), // 'HH:MM' 24h
  category: text('category'), // free text: trading | work | health | study | personal | ...
  /**
   * Todos only. Which horizon it belongs to: 'soon' | 'mid' | 'long'.
   * NULL = unfiled, which the Life panel shows in its own section — so existing
   * rows keep rendering without a backfill. Constrained in the DB (69 migration).
   */
  bucket: text('bucket'),
  /**
   * Events only. A palette KEY ('teal', 'amber', …), never a hex, so the theme can
   * be re-tuned without rewriting rows. NULL keeps the category-derived colour that
   * predates this column, so nothing changes until Daniel picks one.
   */
  color: text('color'),
  done: boolean('done').default(false).notNull(), // todos only
  /**
   * Manual position inside a todo's own list (one list = one day + one horizon).
   * `created_at` used to be the only order, so the only way to put a task first was
   * to have made it first. Ascending; a new row gets max+10 in its own list so it
   * lands at the bottom. All 0 (the default) keeps created_at as the tiebreak.
   */
  sortOrder: integer('sort_order').default(0).notNull(),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

// ─── Agenda overrides — Daniel's site-side edits to an Obsidian agenda entry ─
// WHY THIS EXISTS (and why the site does NOT just rewrite `daily_agenda`):
// `daily_agenda` belongs to Whispersonalbot, whose POST replaces a whole date's
// `entries`. If the site edited that array directly, the bot's next push would
// SILENTLY REVERT Daniel's drag — and he would have no way to tell why.
//
// So a drag writes an OVERRIDE here instead. The calendar renders
// `agenda entry + override`, which means:
//   - his edit always wins, even after the bot re-pushes the original;
//   - the bot can read the overrides, fix the Obsidian file to match, then clear
//     them — which is the whole reconciliation loop (see the bot's
//     `daily-agenda-push` skill).
//
// KEYED BY (user_id, date, title) — NOT by array index. The bot rewrites the
// array wholesale, so an index points at a different entry the moment anything
// is added or removed; a title is stable across pushes. (Assumes one entry per
// title per day, which is true of Daniel's real agenda.)
export const agendaOverrides = pgTable('agenda_overrides', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: text('user_id').notNull(),
  date: text('date').notNull(), // the agenda day the entry belongs to
  title: text('title').notNull(), // matches the entry's title in daily_agenda
  movedToDate: text('moved_to_date'), // null = stayed on `date`; set by a cross-day drag
  startTime: text('start_time'), // null = all-day
  endTime: text('end_time'),
  // true = he deleted this entry from the calendar. Recorded rather than applied, because the
  // calendar cannot delete from the bot's `daily_agenda` — see 71-agenda-override-deleted.mjs.
  deleted: boolean('deleted').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

// Deliberately NOT linked to accounts or challenges: a note survives an account
// being archived or failed.
export const planNotes = pgTable('plan_notes', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id).notNull(),
  horizon: text('horizon').notNull(),        // 'daily' | 'short_term' | 'mid_term' | 'long_term'
  title: text('title').notNull(),
  body: text('body').default(''),
  priority: integer('priority').default(0),
  parentId: uuid('parent_id').references((): any => planNotes.id, { onDelete: 'cascade' }),
  sortOrder: integer('sort_order').default(0),
  completed: boolean('completed').default(false),
  completedAt: timestamp('completed_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export type PlanNote = typeof planNotes.$inferSelect;
export type NewPlanNote = typeof planNotes.$inferInsert;

// ─── Bot notes — Ticksensei's own scratchpad ────────────────────────────────
//
// Free-text facts the BOT owns and maintains, so it does not have to carry them
// in memory or in its skill. Bill due-dates, minimum payments, standing
// instructions — things that change and must be editable without a code change.
//
// `key` is the upsert handle (unique per user, case-insensitive) so re-stating a
// fact UPDATES it rather than piling up duplicates.
//
// `accountRef` is a loose TEXT pointer to a budget account — deliberately not a
// FK, because budget accounts live in a JSONB document and a fact about a bill
// should outlive the account row.
export const botNotes = pgTable('bot_notes', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id).notNull(),
  key: text('key').notNull(),
  value: text('value').notNull(),
  category: text('category'),        // 'bill' | 'deadline' | 'rule' | 'general' …
  accountRef: text('account_ref'),
  sortOrder: integer('sort_order').default(0).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export type BotNote = typeof botNotes.$inferSelect;
export type NewBotNote = typeof botNotes.$inferInsert;

export type PersonalTrade = typeof personalTrades.$inferSelect;
export type NewPersonalTrade = typeof personalTrades.$inferInsert;
export type PersonalAccountBalance = typeof personalAccountBalance.$inferSelect;
export type NewPersonalAccountBalance = typeof personalAccountBalance.$inferInsert;

// Export types
export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type Session = typeof sessions.$inferSelect;
export type NewSession = typeof sessions.$inferInsert;
export type Subscription = typeof subscriptions.$inferSelect;
export type NewSubscription = typeof subscriptions.$inferInsert;
export type PropFirm = typeof firms.$inferSelect;
export type NewPropFirm = typeof firms.$inferInsert;
export type Challenge = typeof challenges.$inferSelect;
export type NewChallenge = typeof challenges.$inferInsert;
export type Payout = typeof payouts.$inferSelect;
export type NewPayout = typeof payouts.$inferInsert;
export type UserState = typeof userState.$inferSelect;
export type NewUserState = typeof userState.$inferInsert;
export type TradingAccount = typeof tradingAccounts.$inferSelect;
export type NewTradingAccount = typeof tradingAccounts.$inferInsert;
export type Trade = typeof trades.$inferSelect;
export type NewTrade = typeof trades.$inferInsert;
export type AccountDailyOrder = typeof accountDailyOrder.$inferSelect;
export type NewAccountDailyOrder = typeof accountDailyOrder.$inferInsert;
export type CalendarAccount = typeof calendarAccounts.$inferSelect;
export type NewCalendarAccount = typeof calendarAccounts.$inferInsert;
export type CalendarEntry = typeof calendarEntries.$inferSelect;
export type NewCalendarEntry = typeof calendarEntries.$inferInsert;
export type BudgetTransaction = typeof budgetTransactions.$inferSelect;
export type NewBudgetTransaction = typeof budgetTransactions.$inferInsert;
export type BudgetAccount = typeof budgetAccounts.$inferSelect;
export type NewBudgetAccount = typeof budgetAccounts.$inferInsert;
export type BudgetStateRow = typeof budgetState.$inferSelect;
export type NewBudgetStateRow = typeof budgetState.$inferInsert;

// ─── Vest Markets instant accounts (Nov 13 2026) ─────────────────────────────
//
// Instant accounts are a DIFFERENT PRODUCT, not a stage of an eval. They sit in
// their OWN tables so that no eval query, statistic, or account list can ever
// pick them up by accident.
//
// Why not reuse trading_accounts with a flag: every existing surface reads
// `trading_accounts` wholesale (dashboard counts, drawdown tracker, copy-trade
// groups, cockpit picker, pass-rate stats). A flag would mean auditing and
// filtering all of them, and one forgotten filter would put a no-eval account
// into the pass-rate denominator — which is exactly the bug this avoids.
// Segregated by schema, not by remembering to filter.
//
// MONEY MODEL. On a Vest instant account the one-time payment IS the max
// drawdown, and it is NEVER recoverable — funded accounts cannot receive
// deposits, the trading capital is Vest's. So `cost` is 100% sunk expense, and
// an instant account's full loss is exactly `cost`. Break-even (post-split)
// requires claimed >= cost, because the 95% split is already applied at claim.
export const instantAccounts = pgTable('instant_accounts', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id).notNull(),
  nickname: text('nickname').notNull(),                 // V1, V2, …
  /** WHICH INSTANT PRODUCT. Text, not firms.id — that table is the EVAL registry
   *  and a crypto instant firm in the challenge picker would be nonsense. Mirrors
   *  prop_trades.firm. Blank is rejected by a CHECK: a firm name is a filter key,
   *  and '' would be an invisible firm that swallows rows out of every filter. */
  firm: text('firm').notNull().default('Vest Markets'),
  accountSize: decimal('account_size', { precision: 12, scale: 2 }).notNull(), // 500 / 5000 / 10000 / 25000
  cost: decimal('cost', { precision: 12, scale: 2 }).notNull(),                // == the max drawdown
  purchasedAt: text('purchased_at').notNull(),          // YYYY-MM-DD
  status: text('status').notNull().default('alive'),    // alive | dead
  diedAt: text('died_at'),                              // YYYY-MM-DD, set when status -> dead
  fundingSource: text('funding_source'),                // card | crypto | credit — credit means a "win" is repayment
  notes: text('notes'),
  /** The budget ledger row this purchase booked (see budgetLedger.ts). Nullable:
   *  accounts logged before instant money reached the budget have none, and a
   *  purchase bought without a budgetAccountId books nothing (the API warns). */
  budgetTxnId: text('budget_txn_id'),
  /** Which budget account the money came from — needed to re-create the expense
   *  when the price or date is corrected, since the ledger row is keyed by id. */
  budgetAccountId: text('budget_account_id'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// One row per Claim Profit request. Vest pays on demand with no minimum, so an
// account can claim many times — which is why the amount is an EVENT here and
// not a running total on the account row.
export const instantClaims = pgTable('instant_claims', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id).notNull(),
  accountId: uuid('account_id')
    .references(() => instantAccounts.id, { onDelete: 'cascade' })
    .notNull(),
  amount: decimal('amount', { precision: 12, scale: 2 }).notNull(), // POST-split
  claimedAt: text('claimed_at').notNull(),              // YYYY-MM-DD
  notes: text('notes'),
  /** Income ledger row, written ONLY when a budget account was named — money still
   *  sitting on the firm's platform is not in a bank account yet. Same rule as eval
   *  payouts, which never move money without an explicit allocation. */
  budgetTxnId: text('budget_txn_id'),
  budgetAccountId: text('budget_account_id'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export type InstantAccount = typeof instantAccounts.$inferSelect;
export type NewInstantAccount = typeof instantAccounts.$inferInsert;
export type InstantClaim = typeof instantClaims.$inferSelect;
export type NewInstantClaim = typeof instantClaims.$inferInsert;
