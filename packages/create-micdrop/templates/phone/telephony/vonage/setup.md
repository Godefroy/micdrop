In the [Vonage dashboard](https://dashboard.nexmo.com), create an application
with **Voice** turned on. Set its **Answer URL** to
`https://<PUBLIC_HOST>/vonage/answer`, HTTP GET, and its **Event URL** to
`https://<PUBLIC_HOST>/vonage/event`. Link your number to the application.

Transfers need a JWT signed with the key of the application, so this template
leaves them out: `src/telephony.ts` says where to add them.
