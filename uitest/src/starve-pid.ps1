# load-aware-deadlines LAD3.1 (LAD-D9) — настоящий голод одного процесса для замка scenario-render-starved.ts: процесс
# прибивается к ядру Core, где стоят Threads занятых потоков обычного приоритета, один из них выше. Остальные ядра
# свободны. Через Sec секунд жертве возвращаются прежние ядра. Печатает «started», когда голод начался, и «done» в конце.
# К ядру прибиты только занятые потоки: управляющий свободен, поэтому голод кончается в срок, а не когда каждый из них
# дождётся своей очереди.
param([int]$Victim, [int]$Core = 15, [int]$Threads = 200, [int]$Sec = 20)
Add-Type -TypeDefinition @'
using System; using System.Diagnostics; using System.Runtime.InteropServices; using System.Threading;
public static class PinStarve {
  [DllImport("kernel32.dll")] static extern IntPtr GetCurrentThread();
  [DllImport("kernel32.dll")] static extern UIntPtr SetThreadAffinityMask(IntPtr thread, UIntPtr mask);
  public static void Run(int victim, int core, int threads, int sec) {
    ulong mask = 1UL << core;
    Process v = Process.GetProcessById(victim);
    IntPtr old = v.ProcessorAffinity;
    ManualResetEvent go = new ManualResetEvent(false);
    int ready = 0;
    try {
      for (int i = 0; i < threads; i++) {
        Thread t = new Thread(() => {
          SetThreadAffinityMask(GetCurrentThread(), (UIntPtr)mask);
          Interlocked.Increment(ref ready); go.WaitOne();
          long x = 1; for (;;) x = x * 1103515245 + 12345;
        });
        t.IsBackground = true;
        t.Priority = i == 0 ? ThreadPriority.Highest : ThreadPriority.Normal;
        t.Start();
      }
      while (Volatile.Read(ref ready) < threads) Thread.Sleep(10);
      v.ProcessorAffinity = (IntPtr)(long)mask;
      go.Set();
      Console.WriteLine("started"); Console.Out.Flush();
      Thread.Sleep(sec * 1000);
    } finally { try { v.ProcessorAffinity = old; } catch { } }
    Console.WriteLine("done"); Console.Out.Flush();
    // Занятые потоки сами не кончаются, а умирать им тоже нужна очередь: даём все ядра, иначе это десятки секунд.
    Process.GetCurrentProcess().ProcessorAffinity = old;
    Process.GetCurrentProcess().Kill();
  }
}
'@
[PinStarve]::Run($Victim, $Core, $Threads, $Sec)
