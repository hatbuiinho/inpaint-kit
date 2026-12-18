// Settings lost with an update are put back before the panel reads them.
const settingsFile = require('./settings-file.js');

const limit = new Promise(resolve => setTimeout(resolve, 3000));
Promise.race([settingsFile.restore(), limit])
  .catch(error => console.warn('[TTPQ AI Studio] Không khôi phục được cài đặt:', error))
  .then(() => {
    require('./panel.js');
    settingsFile.save();
  })
  .catch(error => {
    console.error('[TTPQ AI Studio]', error);
    document.getElementById('status').textContent = 'Panel không khởi động được: ' + (error?.message ?? error);
  });
