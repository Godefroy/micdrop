In the [Plivo console](https://console.plivo.com), create a **Voice
application** whose **Answer URL** is `https://<PUBLIC_HOST>/plivo/answer`,
HTTP POST, and link your number to it.

With `PLIVO_AUTH_ID` and `PLIVO_AUTH_TOKEN` in `.env`, the server also hangs up
and transfers through the API of Plivo.
