In the [Twilio console](https://console.twilio.com), open your number, and
under **Voice configuration** set **A call comes in** to the webhook
`https://<PUBLIC_HOST>/twilio/voice`, HTTP POST.

Put the auth token of the account in `TWILIO_AUTH_TOKEN`: the server refuses
the webhooks it did not sign. With `TWILIO_ACCOUNT_SID` too, it transfers and
places calls through the REST API of Twilio.
