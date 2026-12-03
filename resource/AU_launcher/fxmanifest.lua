fx_version 'cerulean'
game 'gta5'

name 'AU_launcher'
description 'AU_launcher sunucu tarafı: launcher oturumu, hile tespiti ve otomatik ban'
version '1.0.0'

-- Yalnız sunucu tarafı; oyunculara hiçbir dosya gönderilmez.
server_scripts {
    'server/main.js',
}

dependency 'oxmysql'
