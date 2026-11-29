In the [Telnyx portal](https://portal.telnyx.com), create a **Call Control**
application whose webhook is `https://<PUBLIC_HOST>/telnyx/webhook`, and
assign your number to it. Put an API key in `TELNYX_API_KEY`: the server
answers each call, transfers it and hangs up through Call Control.
