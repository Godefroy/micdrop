In the [Vonage dashboard](https://dashboard.nexmo.com), create an application
with **Voice** turned on. Set its **Answer URL** to
`https://<PUBLIC_HOST>/vonage/answer`, HTTP GET, and its **Event URL** to
`https://<PUBLIC_HOST>/vonage/event`, HTTP POST. Link your number to the
application.

Copy the signature secret of the account, in its
[settings](https://dashboard.nexmo.com/settings), to `VONAGE_SIGNATURE_SECRET`:
the server refuses the webhooks Vonage did not sign. Applications created
before Vonage signed its webhooks by default need **Use signed webhooks**
turned on in their Voice settings.

With `VONAGE_APPLICATION_ID` and the path of the private key of the
application in `VONAGE_PRIVATE_KEY_PATH`, the server also transfers and places
calls through the Voice API.
