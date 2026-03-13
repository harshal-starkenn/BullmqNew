/**
 * config.js
 *
 * Central configuration for the service.
 */

// If true, the iotPublishWorker will skip the actual AWS IoT publish step.
// This allows you to safely test the entire pipeline on production without
// impacting real devices or cloud resources.
const TEST_MODE = process.env.TEST_MODE === "true";

module.exports = {
  TEST_MODE,
};
