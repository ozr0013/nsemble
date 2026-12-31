# Managing nsemble for Mac

For administrators of schools and companies. nsemble reads its policy from
either of the ways a Mac can be managed. The keys are the same in both.

| Key | Type | When unset | What it does |
| --- | --- | --- | --- |
| `ServerURL` | string | People choose | The only server people can sign in to. `https://`, or `http://` on a private network. Anyone signed in to another server is signed out |
| `OnDeviceModelsOnly` | boolean | `false` | Agents run from this app may only use Apple's on-device model or a Core AI model. Ollama counts as off device, because its address can be any machine |
| `AllowWriteScope` | boolean | `true` | Whether people may create agents, in this app, that skip the approval gate |
| `AllowOfflineCopy` | boolean | `true` | Whether people may keep an offline copy. Turning it off erases an existing one |
| `AllowQuickApproval` | boolean | `true` | Whether proposals can be approved from notifications and the menu bar. `false` means only in the app |

A restriction with the wrong type, such as the string `"true"`, counts as on, and
Settings → General names the key. If a Mac gets policy both ways, every
restriction from either applies.

These rules cover this app. They don't limit the web app or agents connected some
other way; that belongs on the server.

## Configuration profile (MDM)

Edit [`nsemble.mobileconfig`](nsemble.mobileconfig) and deploy it with your device
management service. To try it on one Mac, open the file and approve it in System
Settings → General → Device Management. The values apply without restarting nsemble.

Values someone sets themselves with `defaults write` are ignored. Only values that
macOS reports as forced count.

## Declarative app configuration (DDM)

Put the same keys in the `AppConfig` of a `com.apple.configuration.app.managed`
declaration for `ai.nsemble.mac`. [`app-config.plist`](app-config.plist) is that
dictionary. The Mac has to be managing nsemble as an app for this to arrive.
