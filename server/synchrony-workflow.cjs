const { proxyActivities } = require("@temporalio/workflow");

const { reviewFollowUps } = proxyActivities({
  startToCloseTimeout: "3 minutes",
  retry: { maximumAttempts: 3 },
});

async function synchronyFollowUpSweep() {
  await reviewFollowUps();
}

module.exports = { synchronyFollowUpSweep };
