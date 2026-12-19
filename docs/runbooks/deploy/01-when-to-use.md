## When to use

- First install of the **staging** host and then of the **production** host (topology T1 or T2, go-live O1).
- Every regular release (one or several components) after that.
- Deploying only one app, or rebuilding web for one environment (its `NEXT_PUBLIC_*` values are baked at build time).

