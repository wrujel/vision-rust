# WebGPU in a dedicated worker locks up the whole page

A report for the developers of Chrome. It has not been sent. The place for it is <https://issues.chromium.org>.

## Summary

With the feature `WebGPUMultithreadDawnWireOnWorkers`, a dedicated worker that submits work and reads results back
deadlocks with `Chrome_ChildIOThread` sooner or later. The renderer then receives no messages at all, so the page
stops painting for good. Cross-origin frames go on, because they live in other processes.

The feature is not something the user switched on. An ordinary Chrome had it, most likely through a field trial. There a page
that runs an object detector in a worker, about 31 pictures and 1,600 submissions a second, stood still after 29 minutes. With the feature switched on in a test, the same
detector froze after 7.5 and after 23.4 minutes in a worker. On the main thread it did 58,000 pictures in 45 minutes.

## How to see it

1. Start Chrome with `--enable-features=WebGPUMultithreadDawnWireOnWorkers`.
2. Open [chrome-worker-freeze.html](chrome-worker-freeze.html) from a local server.
3. The number on the page stops within about a minute, and the page with it. Four runs took between 16 and 27 seconds.

Without the feature the same page did 51,500 rounds in two minutes and was still running. The same calls on the main thread
are fine with the feature on: 94,000 rounds in two minutes.

## What waits for what

Both stacks were taken from the frozen page in the ordinary Chrome. The names come from trace events and log strings
in `chrome.dll`. The small page stops at the same addresses: all 11 of the worker, and the first 15 of the other
thread, down to its message loop.

| Thread                 | Holds                                             | Waits for                                                   |
| :--------------------- | :------------------------------------------------ | :---------------------------------------------------------- |
| DedicatedWorker thread | the lock of the Dawn wire client                  | the lock that `CommandBufferProxyImpl::Flush` takes         |
| Chrome_ChildIOThread   | the lock that `CommandBufferProxyImpl` holds here | the lock of the Dawn wire client, to handle return commands |

Which locks these are is a conclusion from the two stacks, not something read from the source.

```
DedicatedWorker thread                          Chrome_ChildIOThread
RtlAcquireSRWLockExclusive                      RtlAcquireSRWLockExclusive
chrome.dll+0x41146fa                            chrome.dll+0x594d9d9
chrome.dll+0x315deeb  CommandBufferProxyImpl::Flush
                                                chrome.dll+0x8891471  "DawnReturnCommands"
chrome.dll+0x4350f6   CommandBufferHelper::Flush
                                                chrome.dll+0x8891d2d  WebGPUImplementation::OnGpuControlReturnData
chrome.dll+0x6629fff                            chrome.dll+0xb5eda2e
chrome.dll+0x5e87fd7                            chrome.dll+0xb5ec709
chrome.dll+0x88939e5  DawnClientSerializer::Flush
                                                chrome.dll+0x6693c26  gpu.mojom.CommandBufferClient
chrome.dll+0x8891b4b                            chrome.dll+0x4cbea80
chrome.dll+0xe843074                            chrome.dll+0x4cbe5c5
chrome.dll+0xf13aedf  GPUQueue.submit()
```

The worker always gets there through a `CommandBufferHelper::Flush` from inside `DawnClientSerializer::Flush`, but not
always by the same way. The stack above looks like the periodic flush check. Another frozen page had
`CommandBufferHelper::InsertToken` in its place (chrome.dll+0x8893a25, 0x1476fc, 0x4e58f68). Most submissions only flush
after the serializer is done, which would explain why it takes a while.

A heavier loop, with 60 empty submissions between results, crashes the renderer within three seconds instead of
freezing it. That may be a second problem.

## Seen with

- Chrome 158.0.8127.110, 64-bit, on Windows 11 Pro 10.0.26300
- NVIDIA GeForce RTX 4070 Ti
- 28 December 2026
