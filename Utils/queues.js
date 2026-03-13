const { Queue } = require("bullmq");
const IORedis = require("ioredis");

// ─── Shared Redis connection for BullMQ ────────────────────────────────────
// maxRetriesPerRequest: null is REQUIRED by BullMQ — do not remove
const redisConnection = new IORedis({
  host: process.env.REDIS_HOST || "127.0.0.1",
  port: parseInt(process.env.REDIS_PORT) || 6379,
  password: process.env.REDIS_PASSWORD || undefined,
  maxRetriesPerRequest: null,
  enableReadyCheck: false,
});

redisConnection.on("connect", () =>
  console.log("[BullMQ] Redis connected successfully")
);
redisConnection.on("error", (err) =>
  console.error("[BullMQ] Redis connection error:", err.message)
);

// ─── Queue 1: Raw MQTT messages waiting to be normalized ───────────────────
// Each job payload: { topic: string, message: string }
const mqttQueue = new Queue("mqtt-normalize", {
  connection: redisConnection,
  defaultJobOptions: {
    removeOnComplete: 1000, // keep last 1000 for debugging
    removeOnFail: 5000, // keep failed jobs so nothing is silently lost
    attempts: 3,
    backoff: { type: "exponential", delay: 300 },
  },
});

// ─── Queue 2: Normalized JSONs waiting to publish to AWS IoT Core ──────────
// Each job payload: { normalizedJSON: string }
const iotCoreQueue = new Queue("iot-publish", {
  connection: redisConnection,
  defaultJobOptions: {
    removeOnComplete: 500,
    removeOnFail: 5000,
    attempts: 5, // retry 5× before marking as dead
    backoff: { type: "exponential", delay: 200 },
  },
});

module.exports = { mqttQueue, iotCoreQueue, redisConnection };
