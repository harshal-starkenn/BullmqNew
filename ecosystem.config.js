module.exports = {
  apps: [
    {
      name: "socket-m3-api",
      script: "./index.js",
      instances: 1,
      exec_mode: "fork",
      env: {
        NODE_ENV: "production",
        TEST_MODE: "false",
      },
      env_test: {
        NODE_ENV: "production",
        TEST_MODE: "true",
      },
    },
    {
      name: "normalize-worker",
      script: "./workers/normalizeWorker.js",
      instances: "max",
      exec_mode: "cluster",
      env: {
        NODE_ENV: "production",
      },
    },
    {
      name: "iot-publish-worker",
      script: "./workers/iotPublishWorker.js",
      instances: 4, // Adjust based on CPU cores/load
      exec_mode: "cluster",
      env: {
        NODE_ENV: "production",
        IOT_CONNECTIONS_PER_WORKER: "10",
        TEST_MODE: "false",
      },
      env_test: {
        NODE_ENV: "production",
        IOT_CONNECTIONS_PER_WORKER: "10",
        TEST_MODE: "true",
      },
    },
  ],
};
