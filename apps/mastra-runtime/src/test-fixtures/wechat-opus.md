# Raw Opus voice fixture

`wechat-opus.raw` contains a synthetic 440 Hz tone, not customer audio. Generate
the source with FFmpeg/libopus:

```sh
ffmpeg -v error -f lavfi -i 'sine=frequency=440:sample_rate=16000:duration=0.2' \
  -c:a libopus -b:a 24000 -application voip -frame_duration 20 -f opus tone.ogg
```

Extract the Ogg packets (joining segments until a lacing value below 255), omit
`OpusHead` and `OpusTags`, then write `#!OPUS_RAW_V1` followed by `02 01 00` and
each audio packet preceded by its two-byte little-endian length. The result is
613 bytes with eleven 20 ms packets, including encoder padding.

Framing comes from the [TROpusTool protocol analysis](https://github.com/nomoat/free-asr/blob/8a683de180cedc7a11722b7aeb06ccf6640cf88d/PROTOCOL.md#11-opus_raw_v1-audio-framing--phase-b-polling)
and is independently used in [fcitx5-wetypex](https://github.com/panxuc/fcitx5-wetypex/blob/2635f288db416b7534b6de327ae252b5fb4db234/src/backend/business_services.hpp#L603).

Sakura's 2026-11-16 iLink messages reported `encode_type=7` and started with
`23214f5055535f52` (`#!OPUS_R`). The old decoder logged only eight bytes and
dropped the recording. This fixture verifies support for Tencent's complete raw
Opus format; it is not a recovered WeChat recording. A fresh live note is still
needed to verify the full header and framing used by that client.
