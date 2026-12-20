# Telephone audio quality

Phone audio runs directly between Telnyx and OpenAI Live via SIP/SRTP. The PCMU stream to the dashboard is an independent listening copy.

- `TELNYX_SIP_REGION`: Standard `Europe`Allowed: `US`, `Europe`, `Canada`, `Australia`, `Middle East`.
- `TELNYX_MEDIA_ANCHOR`: Standard `Frankfurt, Germany` for the European SIP region, otherwise `Latency`Other values supported: `Amsterdam, Netherlands`, `London, UK`.
- `TELNYX_AUDIO_OPTIMIZE=false` disables the one-time provider configuration at startup. Already stored provider values are retained; the SIP region remains configured separately.

The device checks the existing active phone number and its application assignment. HD Voice is only turned on when the `hd_voice_enabled` is explicitly disabled. The media location is set to the existing TeXML application; name, webhook address and other fields are retained. Changes are checked via GET. An error does not block server launches or calls and does not activate autonomous workers.

Telnyx uses the Webhook IP for media location selection in TeXML in `Latency` mode. A US web server is not intended to specify the media location of European calls. No undocumented codec attributes are added; Live SIP negotiates the codec via SDP.

HD Voice does not guarantee continuous HD transmission: the target network, carrier and negotiated codec determine the actual available bandwidth.

References:
- https://developers.telnyx.com/docs/voice/programmable-voice/texml-verbs/dial
- https://developers.telnyx.com/api-reference/texml-applications/update-a-texml-application
- https://developers.telnyx.com/docs/voice/sip-trunking/routing/anchorsite-configuration
- https://developers.telnyx.com/api-reference/phone-number-configurations/update-a-phone-number
- https://developers.openai.com/api/docs/guides/voice-sip

`npm run typecheck` includes TeXML webhooks and isolated vendor testing for HD, region, number binding, verification and failure cases; no test calls are triggered.

## Welcome fallback

The acceptance already includes the welcome order. The additional start instruction now waits 2.5 seconds for observed speech instead of 250 milliseconds. First audio output or recognized speech stops this fallback; even a scheduled callback checks the condition again, which reduces competing greeting instructions. It is not evidence of elimination of subsequent packet losses, carrier misfires or any model interruptions.

A real telephone comparison is still required. Reflected audio events on the control channel do not prove the RTP audio quality heard by the caller.
