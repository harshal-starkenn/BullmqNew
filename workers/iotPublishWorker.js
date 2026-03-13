/**
 * iotPublishWorker.js
 *
 * Pulls normalized JSON messages from the "iot-publish" BullMQ queue
 * and publishes them to AWS IoT Core using a CONNECTION POOL.
 *
 * Why a pool?
 *   AWS IoT Core default limit = 100 publishes/sec per connection.
 *   10 connections × 80 safe msgs/sec = 800 msg/sec per worker process.
 *   4 worker processes × 800 = 3,200 msg/sec total.
 *   Increase instances in ecosystem.config.js to scale further.
 *
 * Run with PM2:  pm2 start ecosystem.config.js
 */

const { Worker } = require("bullmq");
const awsIot = require("aws-iot-device-sdk");
const { redisConnection } = require("../Utils/queues");
const { TEST_MODE } = require("../Utils/config"); // ← TEST MODE flag

// ─── AWS IoT Connection Pool ──────────────────────────────────────────────
const NUM_CONNECTIONS = parseInt(process.env.IOT_CONNECTIONS_PER_WORKER) || 10;

const awsIotConfig = {
  keyPath:
    "./Certificates/381fe907ebed8fb5ce2683f30d361978a10b0fca63dd95fc15f2228b1f433768-private.pem.key",
  certPath:
    "./Certificates/381fe907ebed8fb5ce2683f30d361978a10b0fca63dd95fc15f2228b1f433768-certificate.pem.crt",
  caPath: "./Certificates/AmazonRootCA1.pem",
  host: "au1p8ws9jgmvf-ats.iot.ap-south-1.amazonaws.com",
  protocol: "mqtts",
};

// Build the pool — each device gets a unique clientId (no collisions across processes)
const pool = [];
const poolReady = [];

for (let i = 0; i < NUM_CONNECTIONS; i++) {
  const connIdx = i;

  const device = new awsIot.device({
    ...awsIotConfig,
    clientId: `iot-publisher-pid${process.pid}-conn${connIdx}`,
  });

  poolReady.push(false);

  device.on("connect", () => {
    poolReady[connIdx] = true;
    console.log(
      `[IotPublishWorker] Connection ${connIdx} (PID ${process.pid}) READY`
    );
  });

  device.on("reconnect", () => {
    poolReady[connIdx] = false;
    console.warn(`[IotPublishWorker] Connection ${connIdx} reconnecting...`);
  });

  device.on("offline", () => {
    poolReady[connIdx] = false;
    console.warn(`[IotPublishWorker] Connection ${connIdx} went offline`);
  });

  device.on("error", (err) => {
    poolReady[connIdx] = false;
    console.error(
      `[IotPublishWorker] Connection ${connIdx} error: ${err.message}`
    );
  });

  pool.push(device);
}

// ─── Round-Robin Connection Picker ───────────────────────────────────────
let rrIndex = 0;

function getReadyConnection() {
  for (let attempt = 0; attempt < NUM_CONNECTIONS; attempt++) {
    const idx = (rrIndex + attempt) % NUM_CONNECTIONS;
    if (poolReady[idx]) {
      rrIndex = (idx + 1) % NUM_CONNECTIONS;
      return pool[idx];
    }
  }
  return null; // all connections busy/disconnected — BullMQ will retry the job
}

// ─── Publish helper (promisified) ─────────────────────────────────────────
function publish(device, topic, message) {
  return new Promise((resolve, reject) => {
    device.publish(topic, message, { qos: 1 }, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

// ─── BullMQ Worker ───────────────────────────────────────────────────────
const CONCURRENCY = NUM_CONNECTIONS * 80; // 10 conns × 80/sec = 800/sec per process

const iotWorker = new Worker(
  "iot-publish",
  async (job) => {
    const { normalizedJSON } = job.data;
    console.log(
      `[STEP 5] 📥 iotPublishWorker picked up job | jobId: ${job.id}`
    );

    const device = getReadyConnection();
    if (!device) {
      console.error(
        `[STEP 5] ❌ No AWS IoT connection available — will retry | jobId: ${job.id}`
      );
      throw new Error(
        "No AWS IoT connection available — all connections initializing or offline"
      );
    }

    // ── Production Test Mode Guard ───────────────────────────────────────
    if (TEST_MODE) {
      console.log(
        `[TEST_MODE] ⏭️  Skipping AWS IoT publish on topic "starkm3" | jobId: ${job.id}`
      );
      return;
    }

    // All normalized messages publish to the fixed topic 'starkm3'
    // AWS Rule set on topic 'starkm3' will process and route all device data
    try {
      await publish(device, "starkm3", normalizedJSON);
      console.log(
        `[STEP 6] ✅ Successfully published to AWS IoT Core on topic "starkm3" | jobId: ${job.id}`
      );
    } catch (pubErr) {
      console.error(
        `[STEP 6] ❌ Failed to publish to AWS IoT Core | jobId: ${job.id}:`,
        pubErr.message
      );
      throw pubErr; // BullMQ will retry
    }
  },
  {
    connection: redisConnection,
    concurrency: CONCURRENCY,
  }
);

// ─── Logging ──────────────────────────────────────────────────────────────
iotWorker.on("failed", (job, err) => {
  console.error(
    `[IotPublishWorker] Job ${job?.id} failed (attempt ${job?.attemptsMade}): ${err.message}`
  );
});

iotWorker.on("error", (err) => {
  console.error("[IotPublishWorker] Worker error:", err.message);
});

console.log(
  `[IotPublishWorker] Started — PID ${process.pid} | Pool: ${NUM_CONNECTIONS} connections | Concurrency: ${CONCURRENCY}`
);
