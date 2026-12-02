'use strict';

const { UpdateService } = require('./update-service');
const { registerReadOnlyWindow, interfaceCopy } = require('../i18n/i18n-main');
let service;

function getService() {
  if (!service) {
    service = new UpdateService(require('electron'), {
      registerReadOnlyLocale: registerReadOnlyWindow,
      translate: interfaceCopy,
    });
  }
  return service;
}

function initUpdater() {
  return getService().init();
}

function checkForUpdates() {
  return getService().check(true);
}

module.exports = { initUpdater, checkForUpdates };
