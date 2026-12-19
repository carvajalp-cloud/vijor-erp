## 5. Events
```
docker run --rm --network vijor_default natsio/nats-box:latest nats --server nats://nats:4222 stream ls </dev/null   # the streams + DLQ
curl -s 'localhost:8222/jsz?accounts=true&streams=true&consumers=true'                                       # same data from the monitoring port (without accounts=true no consumer is listed)
pnpm demo:phase0                                                                                                 # publish → consume round trip
```
`nats-init` is a one-shot container (it exits after creating the streams), so `docker compose exec nats-init …` does not work: use a throwaway `nats-box` on the `vijor_default` network. Consumers are `<service>-on-<module>`; dead letters land on `dlq.<service>` (stream `VIJOR_DLQ`).

