In the [Plivo console](https://console.plivo.com), create a **Voice
application** whose **Answer URL** is `https://<PUBLIC_HOST>/plivo/answer`,
HTTP POST, and link your number to it.

Put the auth token of the account in `PLIVO_AUTH_TOKEN`: the server refuses
the webhooks Plivo did not sign. With `PLIVO_AUTH_ID` too, it hangs up,
transfers and places calls through the API of Plivo.
