using System.Buffers.Binary;
using System.Text;
using PressInsert.Core.Contracts;
using PressInsert.Win32.Interop;
using Xunit;

namespace PressInsert.Win32.Tests;

[CollectionDefinition("SystemClipboard", DisableParallelization = true)]
public sealed class SystemClipboardCollection;

[Collection("SystemClipboard")]
public sealed class ClipboardEngineTests
{
    [Fact]
    public void SnapshotAndRestore_PreservesMultiFormatTextPngAndCustomBinary()
    {
        using var engine = new ClipboardEngine();
        using IClipboardSnapshot initialHostClipboard = engine.CaptureSnapshot();
        try
        {
            uint pngFormat = ClipboardEngine.RegisterFormat("PNG");
            uint customFormat = ClipboardEngine.RegisterFormat("PressInsert.Win32Tests.CustomBinary");

            byte[] pngBytes = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3, 4, 5, 6];
            byte[] customBytes = [0xDE, 0xAD, 0xBE, 0xEF, 0x42, 0x99];
            byte[] textBytes = Encoding.Unicode.GetBytes("MultiFormat 原文 🚀\0");

            Assert.True(engine.SetRawFormats(new Dictionary<uint, byte[]>
            {
                [NativeMethods.CF_UNICODETEXT] = textBytes,
                [pngFormat] = pngBytes,
                [customFormat] = customBytes,
            }));

            using IClipboardSnapshot snapshot = engine.CaptureSnapshot();
            Assert.False(snapshot.IsEmpty);

            // Overwrite with unrelated plain text (simulating synthetic paste)
            Assert.True(engine.SetText("temporary synthetic payload"));
            Assert.Equal("temporary synthetic payload", engine.GetText());
            Assert.False(engine.HasFormat(customFormat));

            // Restore original multi-format clipboard
            engine.RestoreSnapshot(snapshot);

            Assert.Equal("MultiFormat 原文 🚀", engine.GetText());
            Assert.Equal(pngBytes, engine.GetRawFormat(pngFormat));
            Assert.Equal(customBytes, engine.GetRawFormat(customFormat));
        }
        finally
        {
            engine.RestoreSnapshot(initialHostClipboard);
        }
    }

    [Fact]
    public void SnapshotAndRestore_PreservesEmptyClipboard()
    {
        using var engine = new ClipboardEngine();
        using IClipboardSnapshot initialHostClipboard = engine.CaptureSnapshot();
        try
        {
            Assert.True(engine.Clear());
            using IClipboardSnapshot emptySnapshot = engine.CaptureSnapshot();
            Assert.True(emptySnapshot.IsEmpty);

            Assert.True(engine.SetText("transient"));
            Assert.True(engine.IsTextReady("transient"));

            engine.RestoreSnapshot(emptySnapshot);
            Assert.False(engine.HasFormat(NativeMethods.CF_UNICODETEXT));
            Assert.Null(engine.GetText());
        }
        finally
        {
            engine.RestoreSnapshot(initialHostClipboard);
        }
    }

    [Fact]
    public void SetFileList_WritesCfHdropAndClearsResidualUnicodeText()
    {
        string tempFile = Path.Combine(Path.GetTempPath(), $"pi-hdrop-{Guid.NewGuid():N}.txt");
        File.WriteAllText(tempFile, "press-insert file payload");

        using var engine = new ClipboardEngine();
        using IClipboardSnapshot initialHostClipboard = engine.CaptureSnapshot();
        try
        {
            // Seed residual text first to guarantee EmptyClipboard removes it
            Assert.True(engine.SetText("residual text that must vanish"));
            Assert.True(engine.HasFormat(NativeMethods.CF_UNICODETEXT));

            Assert.True(engine.SetFileList([tempFile]));
            Assert.True(engine.IsFileListReady());
            Assert.False(engine.HasFormat(NativeMethods.CF_UNICODETEXT));
            Assert.Null(engine.GetText());

            IReadOnlyList<string> files = engine.GetFileList();
            Assert.Single(files);
            Assert.Equal(tempFile, files[0]);

            ClipboardCapturedItem? captured = engine.ReadCurrentItem();
            Assert.NotNull(captured);
            Assert.Equal(ClipboardCapturedKind.FilePath, captured!.Kind);
            Assert.Equal(tempFile, captured.FilePath);
        }
        finally
        {
            engine.RestoreSnapshot(initialHostClipboard);
            if (File.Exists(tempFile))
            {
                File.Delete(tempFile);
            }
        }
    }

    [Fact]
    public void ReadCurrentItem_ClassifiesUrlTextSentinelAndDibToPng()
    {
        using var engine = new ClipboardEngine();
        using IClipboardSnapshot initialHostClipboard = engine.CaptureSnapshot();
        try
        {
            // 1. Test sentinel must be ignored
            Assert.True(engine.SetText(PressInsertConstants.ClipboardTestSentinel));
            Assert.Null(engine.ReadCurrentItem());

            // 2. HTTP(S) URL
            Assert.True(engine.SetText("https://github.com/ThreeArisesAll/press-insert"));
            ClipboardCapturedItem? urlItem = engine.ReadCurrentItem();
            Assert.NotNull(urlItem);
            Assert.Equal(ClipboardCapturedKind.Url, urlItem!.Kind);
            Assert.Equal("https://github.com/ThreeArisesAll/press-insert", urlItem.UrlValue);
            Assert.False(string.IsNullOrWhiteSpace(urlItem.ContentFingerprint));

            // 3. Regular text
            Assert.True(engine.SetText("Hello Windows Native"));
            ClipboardCapturedItem? textItem = engine.ReadCurrentItem();
            Assert.NotNull(textItem);
            Assert.Equal(ClipboardCapturedKind.Text, textItem!.Kind);
            Assert.Equal("Hello Windows Native", textItem.TextValue);

            // 4. CF_DIB -> PNG conversion
            byte[] dib = BuildTest32BppDib(2, 2);
            Assert.True(engine.SetRawFormats(new Dictionary<uint, byte[]>
            {
                [NativeMethods.CF_DIB] = dib,
            }));

            ClipboardCapturedItem? imgItem = engine.ReadCurrentItem();
            Assert.NotNull(imgItem);
            Assert.Equal(ClipboardCapturedKind.ImageBytes, imgItem!.Kind);
            Assert.Equal("png", imgItem.Extension);
            Assert.NotNull(imgItem.BinaryData);
            Assert.True(imgItem.BinaryData!.Length > 24);
            Assert.Equal(new byte[] { 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A }, imgItem.BinaryData[..8]);
        }
        finally
        {
            engine.RestoreSnapshot(initialHostClipboard);
        }
    }

    [Fact]
    public void ClipboardMonitor_PauseGuardSuppressesSelfWritesAndCapturesExternalChanges()
    {
        using var engine = new ClipboardEngine();
        using IClipboardSnapshot initialHostClipboard = engine.CaptureSnapshot();
        string mediaDir = Path.Combine(Path.GetTempPath(), $"pi-clip-media-{Guid.NewGuid():N}");

        try
        {
            using var monitor = new ClipboardMonitorService(engine, mediaDir);
            var captured = new List<ClipboardCapturedItem>();
            using var capturedSignal = new ManualResetEventSlim(false);
            monitor.ClipboardChanged += (_, item) =>
            {
                lock (captured)
                {
                    captured.Add(item);
                }
                capturedSignal.Set();
            };

            monitor.Start();
            Assert.True(monitor.IsRunning);

            // Writes inside PauseMonitoring() must NEVER be captured even after pause ends.
            using (monitor.PauseMonitoring())
            {
                Assert.True(engine.SetText("self-paste-while-paused"));
                Thread.Sleep(350);
            }

            Thread.Sleep(350);
            lock (captured)
            {
                Assert.Empty(captured);
            }

            // External write after resuming must be captured promptly.
            string expected = $"external-copy-{Guid.NewGuid():N}";
            Assert.True(engine.SetText(expected));
            Assert.True(capturedSignal.Wait(TimeSpan.FromSeconds(3)), "Monitor did not observe clipboard change in time.");

            lock (captured)
            {
                Assert.Contains(captured, i => i.Kind == ClipboardCapturedKind.Text && i.TextValue == expected);
            }

            monitor.Stop();
            Assert.False(monitor.IsRunning);
        }
        finally
        {
            engine.RestoreSnapshot(initialHostClipboard);
            if (Directory.Exists(mediaDir))
            {
                Directory.Delete(mediaDir, recursive: true);
            }
        }
    }

    [Fact]
    public void ClipboardMonitor_RapidStartStopCyclesDoNotThrowOrRace()
    {
        using var engine = new ClipboardEngine();
        using var monitor = new ClipboardMonitorService(engine);

        for (int i = 0; i < 8; i++)
        {
            monitor.Start();
            Assert.True(monitor.IsRunning);
            monitor.Stop();
            Assert.False(monitor.IsRunning);
        }
    }

    [Fact]
    public async Task ClipboardMonitor_StopThenStartWhileReadBlockedNeverRunsConcurrentReaders()
    {
        var blockingEngine = new BlockingReadClipboardEngine();
        using var monitor = new ClipboardMonitorService(blockingEngine);

        monitor.Start();
        blockingEngine.BumpSequence();
        Assert.True(blockingEngine.EnteredFirstRead.Wait(TimeSpan.FromSeconds(2)));

        // While worker #1 is blocked inside ReadCurrentItem, invoke Stop() -> Start() on another thread
        // and verify two concurrent readers can NEVER execute simultaneously.
        Task stopAndRestart = Task.Run(() =>
        {
            monitor.Stop();
            monitor.Start();
            blockingEngine.BumpSequence();
        });

        await Task.Delay(250);
        blockingEngine.ReleaseFirstRead.Set();

        await stopAndRestart.WaitAsync(TimeSpan.FromSeconds(5));
        Assert.True(blockingEngine.SecondReadCompleted.Wait(TimeSpan.FromSeconds(3)));
        Assert.Equal(1, blockingEngine.MaxConcurrentReads);

        monitor.Stop();
    }

    private sealed class BlockingReadClipboardEngine : IClipboardEngine
    {
        private int _sequence = 1;
        private int _readCount;
        private int _activeReads;
        private int _maxConcurrentReads;

        public ManualResetEventSlim EnteredFirstRead { get; } = new(false);
        public ManualResetEventSlim ReleaseFirstRead { get; } = new(false);
        public ManualResetEventSlim SecondReadCompleted { get; } = new(false);
        public int MaxConcurrentReads => Volatile.Read(ref _maxConcurrentReads);

        public void BumpSequence() => Interlocked.Increment(ref _sequence);

        public ClipboardCapturedItem? ReadCurrentItem()
        {
            int active = Interlocked.Increment(ref _activeReads);
            int prevMax;
            while (active > (prevMax = Volatile.Read(ref _maxConcurrentReads)))
            {
                Interlocked.CompareExchange(ref _maxConcurrentReads, active, prevMax);
            }

            try
            {
                int count = Interlocked.Increment(ref _readCount);
                if (count == 1)
                {
                    EnteredFirstRead.Set();
                    ReleaseFirstRead.Wait(TimeSpan.FromSeconds(5));
                }
                else
                {
                    SecondReadCompleted.Set();
                }

                return new ClipboardCapturedItem(ClipboardCapturedKind.Text, TextValue: $"item-{count}");
            }
            finally
            {
                Interlocked.Decrement(ref _activeReads);
            }
        }

        public uint GetSequenceNumber() => (uint)Volatile.Read(ref _sequence);
        public IClipboardSnapshot CaptureSnapshot() => throw new NotSupportedException();
        public void RestoreSnapshot(IClipboardSnapshot snapshot) => throw new NotSupportedException();
        public bool SetText(string text) => true;
        public string? GetText() => null;
        public bool SetFileList(IReadOnlyList<string> filePaths) => true;
        public bool IsTextReady(string expectedText) => true;
        public bool IsFileListReady() => true;
    }

    internal static byte[] BuildTest32BppDib(int width, int height)
    {
        int headerSize = 40;
        int stride = width * 4;
        byte[] dib = new byte[headerSize + (stride * height)];

        BinaryPrimitives.WriteUInt32LittleEndian(dib.AsSpan(0, 4), (uint)headerSize);
        BinaryPrimitives.WriteInt32LittleEndian(dib.AsSpan(4, 4), width);
        BinaryPrimitives.WriteInt32LittleEndian(dib.AsSpan(8, 4), height);
        BinaryPrimitives.WriteUInt16LittleEndian(dib.AsSpan(12, 2), 1);  // planes
        BinaryPrimitives.WriteUInt16LittleEndian(dib.AsSpan(14, 2), 32); // bpp
        BinaryPrimitives.WriteUInt32LittleEndian(dib.AsSpan(16, 4), 0);  // BI_RGB

        for (int i = headerSize; i < dib.Length; i += 4)
        {
            dib[i] = 0x10;     // B
            dib[i + 1] = 0x80; // G
            dib[i + 2] = 0xF0; // R
            dib[i + 3] = 0xFF; // A
        }

        return dib;
    }
}
