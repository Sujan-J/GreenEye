
const { app, BrowserWindow, session } = require('electron');

let mainWindow;

function createWindow() {
    mainWindow = new BrowserWindow({
        width: 1400,
        height: 900,
        minWidth: 1000,
        minHeight: 650,
        title: 'GreenEye - Anti-Littering AI Surveillance System',

        webPreferences: {
            nodeIntegration: false,
            contextIsolation: true
        }
    });

    // Allow camera and microphone permissions when requested.
    session.defaultSession.setPermissionRequestHandler(
        (webContents, permission, callback) => {
            if (permission === 'media') {
                callback(true);
            } else {
                callback(false);
            }
        }
    );

    // Load the existing GreenEye frontend through Express.
    mainWindow.loadURL('http://localhost:5000');

    mainWindow.on('closed', () => {
        mainWindow = null;
    });
}

app.whenReady().then(() => {
    createWindow();

    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) {
            createWindow();
        }
    });
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
        app.quit();
    }
});
