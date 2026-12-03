module.exports = {
  apps: [{
    name: "osteomed-backend",
    script: "index.js",
    cwd: __dirname,
    env: { NODE_ENV: "production" },
  }],
};
