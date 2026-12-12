module.exports = {
  apps: [
    {
      name: 'spideriz-bot',
      script: 'bot/index.js',
      autorestart: true,
      watch: false,
      max_restarts: 10,
      max_memory_restart: '500M',
      env: {
        NODE_ENV: 'production'
      }
    }
  ]
};
