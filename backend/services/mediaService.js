import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import multer from 'multer';
import { v2 as cloudinary } from 'cloudinary';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const uploadsDir = path.join(__dirname, '../../uploads');
export const videosDir = path.join(__dirname, '../../video-uploads');
export const checksDir = path.join(__dirname, '../../temporary-checks');

fs.mkdirSync(uploadsDir, { recursive: true });
fs.mkdirSync(videosDir, { recursive: true });
fs.mkdirSync(checksDir, { recursive: true });

export function configureCloudinary() {
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET
  });
}

configureCloudinary();

export function imageFileFilter(req, file, cb) {
  const allowedExt = new Set(['.jpg', '.jpeg', '.png', '.webp', '.bmp']);
  const ext = path.extname(file.originalname || '').toLowerCase();
  if (file.mimetype?.startsWith('image/') || allowedExt.has(ext)) {
    cb(null, true);
  } else {
    cb(new Error('Only image files are allowed.'));
  }
}

export function videoFileFilter(req, file, cb) {
  const allowedExt = new Set(['.mp4', '.mov', '.avi', '.mkv', '.webm']);
  const ext = path.extname(file.originalname || '').toLowerCase();
  if (file.mimetype?.startsWith('video/') || allowedExt.has(ext)) {
    cb(null, true);
  } else {
    cb(new Error('Only video files are allowed.'));
  }
}

function makeDiskStorage(destination, prefix, fallbackExt) {
  return multer.diskStorage({
    destination,
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname || '') || fallbackExt;
      const rand = crypto.randomBytes(3).toString('hex');
      cb(null, `${prefix}-${Date.now()}-${rand}${ext}`);
    }
  });
}

export const imageUpload = multer({
  storage: makeDiskStorage(uploadsDir, 'evidence', '.jpg'),
  fileFilter: imageFileFilter,
  limits: { fileSize: 15 * 1024 * 1024 }
});

export const checkUpload = multer({
  storage: makeDiskStorage(checksDir, 'check', '.jpg'),
  fileFilter: imageFileFilter,
  limits: { fileSize: 15 * 1024 * 1024 }
});

export const videoUpload = multer({
  storage: makeDiskStorage(videosDir, 'video', '.mp4'),
  fileFilter: videoFileFilter,
  limits: { fileSize: 100 * 1024 * 1024 }
});

export function computeFileSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', chunk => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

export function cleanupTempFile(filePath) {
  if (filePath) {
    fs.promises.unlink(filePath).catch(() => {});
  }
}

export async function destroyCloudinaryAsset(publicId, resourceType = 'image') {
  if (!publicId) return;
  await cloudinary.uploader.destroy(publicId, { resource_type: resourceType }).catch(err => {
    console.error('Cloudinary asset cleanup failed:', err.message);
  });
}

export async function uploadImageEvidence(source, folder = 'greeneye/evidence') {
  return cloudinary.uploader.upload(source, {
    folder,
    resource_type: 'image'
  });
}

export async function uploadVideoEvidence(filePath, folder = 'greeneye/video-evidence') {
  return cloudinary.uploader.upload(filePath, {
    folder,
    resource_type: 'video'
  });
}

export function escapeCsvCell(value) {
  let text = String(value ?? '');
  if (/^[\s]*[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  return `"${text.replace(/"/g, '""')}"`;
}
