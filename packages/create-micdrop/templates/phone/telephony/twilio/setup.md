In the [Twilio console](https://console.twilio.com), open your number, and
under **Voice configuration** set **A call comes in** to the webhook
`https://<PUBLIC_HOST>/twilio/voice`, HTTP POST.

Transfers go through the REST API of Twilio, so they also need
`TWILIO_ACCOUNT_SID` and `TWILIO_AUTH_TOKEN` in `.env`.

SignalWire speaks the same protocol: point its number to the same webhook.
