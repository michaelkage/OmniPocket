import fs from "node:fs";
import assert from "node:assert/strict";
import vm from "node:vm";

const context = { console, JSON, Date, Math, Intl, structuredClone };
context.window = context;
vm.createContext(context);
vm.runInContext(fs.readFileSync("domain.js", "utf8"), context);

const E = context.OmniPocketEngine;
assert(E, "Engine should initialize");

const state = {
  settings: { baseCurrency: "NGN", fx: { rates: { NGN: { NGN: 1, USD: 1 / 1500 }, USD: { NGN: 1500, USD: 1 } } } },
  accounts: [
    { id: "a", currency: "NGN", openingBalance: 1000, balance: 1000, archived: false },
    { id: "b", currency: "NGN", openingBalance: 0, balance: 0, archived: false }
  ],
  transactions: [
    { id: "pending", type: "expense", status: "recorded", bankStatus: "pending", date: "2026-09-25", createdAt: 1, sourceAccountId: "a", amount: 200, currency: "NGN" },
    { id: "posted", type: "expense", status: "recorded", bankStatus: "posted", date: "2026-09-25", createdAt: 2, sourceAccountId: "a", amount: 100, currency: "NGN" },
    { id: "failed", type: "expense", status: "recorded", bankStatus: "failed", date: "2026-09-25", createdAt: 3, sourceAccountId: "a", amount: 50, currency: "NGN" }
  ],
  goals: [],
  snapshots: []
};

assert.equal(E.balancesAt(state).find(a => a.id === "a").balance, 900);
const materialized = E.balancesAt(state);
state.accounts = materialized;
assert.equal(E.netWorth(state), 900);
assert.equal(E.convert(state, 1500, "NGN", "USD"), 1);

// A transfer FX rate is source → received currency, never source → goal currency.
const fxGoalState = {
  settings: { baseCurrency: "NGN", fx: { rates: { NGN: { USD: 1 / 1500 }, USD: { NGN: 1500 } } } },
  accounts: [
    { id: "ngn", currency: "NGN", openingBalance: 0, balance: 0 },
    { id: "usd", currency: "USD", openingBalance: 0, balance: 0 }
  ],
  transactions: [{
    id: "fx-transfer", type: "transfer", date: "2026-09-25", status: "recorded",
    sourceAccountId: "ngn", destinationAccountId: "usd",
    amount: 1500, currency: "NGN", receivedAmount: 0.9, receivedCurrency: "USD", fxRate: 0.0006
  }]
};
const bothAccountsGoal = { currency: "USD", accountIds: ["ngn", "usd"] };
const sourceOnlyGoal = { currency: "USD", accountIds: ["ngn"] };
const destinationOnlyGoal = { currency: "USD", accountIds: ["usd"] };
assert.ok(Math.abs(E.goalContributionHistory(fxGoalState, bothAccountsGoal)[0].value - (-0.1)) < 1e-9, "combined cross-currency goal contribution should be -0.1 within floating-point precision");
assert.equal(E.goalContributionHistory(fxGoalState, sourceOnlyGoal)[0].value, -1);
assert.equal(E.goalContributionHistory(fxGoalState, destinationOnlyGoal)[0].value, 0.9);

assert.equal(E.recordDailySnapshot(state, new Date("2026-09-25T12:00:00Z")).value, 900);

const budgetFixture = {
  settings: { baseCurrency: "NGN", fx: { rates: { NGN: { NGN: 1, USD: 1 / 1500 }, USD: { NGN: 1500, USD: 1 } } } },
  accounts: [{ id: "cash", currency: "NGN", openingBalance: 0, balance: 0 }],
  transactions: [
    { id: "rent", type: "expense", status: "recorded", bankStatus: "posted", date: "2026-09-12", sourceAccountId: "cash", amount: 100, currency: "USD", category: "Rent" },
    { id: "review", type: "expense", status: "needs_review", date: "2026-09-13", sourceAccountId: "cash", amount: 500, currency: "NGN", category: "Rent" },
    { id: "pending", type: "expense", status: "recorded", bankStatus: "pending", date: "2026-09-14", sourceAccountId: "cash", amount: 300, currency: "NGN", category: "Rent" },
    { id: "food", type: "expense", status: "recorded", bankStatus: "posted", date: "2026-09-14", sourceAccountId: "cash", amount: 200, currency: "NGN", category: "Food" }
  ]
};
const budgetResult = E.budgetUsage(budgetFixture, { category: "Rent", amount: 100000, currency: "NGN", period: "monthly" }, new Date(2026, 8, 20));
assert.equal(budgetResult.spent, 150000, "budget usage converts currencies and excludes review/pending activity");
assert.equal(budgetResult.over, true);
assert.equal(budgetResult.periodStart, "2026-09-01");
assert.equal(E.budgetPeriodStart("weekly", new Date(2026, 8, 20)), "2026-09-14");
assert.equal(E.budgetPeriodStart("quarterly", new Date(2026, 8, 20)), "2026-07-01");
assert.equal(E.budgetPeriodStart("yearly", new Date(2026, 8, 20)), "2026-01-01");
assert.equal(E.nextRecurringDate("2026-01-31", "monthly", 31), "2026-02-28");
assert.equal(E.nextRecurringDate("2026-02-28", "monthly", 31), "2026-03-31", "monthly end-of-month schedules preserve their anchor day");
assert.equal(E.nextRecurringDate("2028-02-29", "yearly"), "2029-02-28");
assert.equal(E.nextRecurringDate("2026-12-25", "weekly"), "2027-01-01");
assert.equal(E.nextRecurringDate("2026-01-01", "biweekly"), "2026-01-15");

console.log("OmniPocket domain smoke tests passed");
