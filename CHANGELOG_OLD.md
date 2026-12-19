# Older changes

### 0.1.0 (2026-12-11)

- (@sadam6752-tech) Incoming calls by rules per caller number: a conversation with the AI agent (pi-agent) with speech recognition of ioBroker.voice or an OpenAI compatible server, or leave the call to the other phones / reject it
- (@sadam6752-tech) `ask` accepts a spoken answer (`speech: true`)
- (@sadam6752-tech) Speech of the same text is synthesized only once (cache)
- (@sadam6752-tech) Speech output also over OpenRouter, OpenAI or a compatible server (key in the adapter, in the credential store of admin or from its AI settings), with a voice and model per language and the gender of the voice for the agent
- (@sadam6752-tech) Speech recognition also over OpenRouter, with a fallback speech recognition of your choice
- (@sadam6752-tech) Fallback voice of ioBroker.voice per language
- (@sadam6752-tech) Agent PIN on the keypad before an incoming call reaches the agent

Older changes: [CHANGELOG_OLD.md](CHANGELOG_OLD.md)

### 0.0.1 (2026-12-11)

- (@sadam6752-tech) First version: registers as an IP phone at the FRITZ!Box, calls numbers, speaks a text (TTS of ioBroker.voice) or plays audio, asks for a confirmation digit with escalation over several numbers
