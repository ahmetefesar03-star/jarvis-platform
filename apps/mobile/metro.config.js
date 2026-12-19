// Metro ayarı: monorepo (paketler ../../packages altında) ve çekirdekteki ".js" uzantılı TypeScript içe aktarmaları.
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
const upstream = config.resolver.resolveRequest;

config.resolver.resolveRequest = (context, moduleName, platform) => {
  const resolve = upstream ?? context.resolveRequest;
  // Çekirdek ve yetenekler "./x.js" diye yazar ama dosya x.ts'dir (Node/TypeScript kuralı). Önce .ts'yi dene.
  if (moduleName.startsWith('.') && moduleName.endsWith('.js')) {
    try {
      return resolve(context, moduleName.slice(0, -3) + '.ts', platform);
    } catch {
      /* .ts yoksa olduğu gibi çöz */
    }
  }
  return resolve(context, moduleName, platform);
};

module.exports = config;
