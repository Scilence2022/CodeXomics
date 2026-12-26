'use strict';
const { parentPort, workerData } = require('node:worker_threads');
const { HeadlessGenomeService } = require('./headless-genome-service');

const service = new HeadlessGenomeService(workerData);
parentPort.on('message', async ({ id, action, args }) => {
  try {
    let value;
    if (action === 'load') {
      const descriptor = await service.loadFromFile(args[0]);
      value = { descriptor, version: service.get(descriptor.windowId).sourceVersion };
    } else if (action === 'query') value = service.query(...args);
    else throw new Error('Unknown dataset operation');
    parentPort.postMessage({ id, value });
  } catch (error) {
    parentPort.postMessage({ id, error: error.message });
  }
});
