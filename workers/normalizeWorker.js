/**
 * normalizeWorker.js
 *
 * Pulls raw MQTT messages from the "mqtt-normalize" BullMQ queue,
 * calls your existing jsonNormalization() from normalized.js (UNCHANGED),
 * and pushes the result into the "iot-publish" queue.
 *
 * Run with PM2:  pm2 start workers/normalizeWorker.js --name normalize-worker -i max
 */

const { Worker } = require("bullmq");
const { jsonNormalization } = require("../Utils/normalized"); // YOUR file — untouched
const { saveInvalidToQuest } = require("../Utils/saveToQuest"); // YOUR file — untouched
const { iotCoreQueue, redisConnection } = require("../Utils/queues");

const CONCURRENCY = parseInt(process.env.NORMALIZE_CONCURRENCY) || 100;

const normalizeWorker = new Worker(
  "mqtt-normalize",
  async (job) => {
    const { topic, message } = job.data;
    console.log(
      `[STEP 2] 📥 normalizeWorker picked up job | jobId: ${job.id} | topic: ${topic}`
    );

    // ── Step 1: Parse raw MQTT message ───────────────────────────────────
    let mqttmsg;
    try {
      mqttmsg = JSON.parse(message);
      console.log(
        `[STEP 2] ✅ Parsed MQTT JSON | device_id: ${
          mqttmsg?.device_id || "unknown"
        } | event: ${mqttmsg?.event || "unknown"}`
      );
    } catch (parseErr) {
      console.error(
        `[STEP 2] ❌ JSON parse failed | jobId: ${
          job.id
        } | msg: ${message.substring(0, 100)}`
      );
      await saveInvalidToQuest(message, topic);
      return;
    }

    // ── Step 2: Normalize using YOUR existing normalized.js ──────────────
    let normalizedJSON;
    try {
      normalizedJSON = jsonNormalization(mqttmsg);
      console.log(`[STEP 3] 🔄 Normalized JSON result: ${normalizedJSON}`);
    } catch (normErr) {
      console.error(
        `[STEP 3] ❌ Normalization threw error | jobId: ${job.id}:`,
        normErr.message
      );
      await saveInvalidToQuest(message, topic);
      throw normErr;
    }

    // ── Step 3: Handle invalid / empty result from normalizer ────────────
    if (
      !normalizedJSON ||
      normalizedJSON === "INVALID_JSON" ||
      normalizedJSON === "Failed to NormalizeJSON1:::"
    ) {
      console.warn(
        `[STEP 3] ⚠️  Invalid/discarded normalized result | jobId: ${job.id} | result: ${normalizedJSON}`
      );
      await saveInvalidToQuest(message, topic);
      return;
    }

    // ── Step 4: Push to iot-publish queue ────────────────────────────────
    await iotCoreQueue.add("publish", { normalizedJSON });
    console.log(
      `[STEP 4] ✅ Normalized message pushed to iot-publish queue | jobId: ${job.id}`
    );
  },
  {
    connection: redisConnection,
    concurrency: CONCURRENCY,
  }
);

// ── Logging ──────────────────────────────────────────────────────────────────
normalizeWorker.on("completed", (job) => {
  // Uncomment for verbose logging during testing:
  // console.log(`[NormalizeWorker] Job ${job.id} completed`);
});

normalizeWorker.on("failed", (job, err) => {
  console.error(
    `[NormalizeWorker] Job ${job?.id} failed (attempt ${job?.attemptsMade}): ${err.message}`
  );
});

normalizeWorker.on("error", (err) => {
  console.error("[NormalizeWorker] Worker error:", err.message);
});

console.log(
  `[NormalizeWorker] Started — PID ${process.pid} | Concurrency: ${CONCURRENCY}`
);
