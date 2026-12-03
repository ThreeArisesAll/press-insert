using System.Buffers.Binary;
using System.IO.Compression;

namespace PressInsert.Win32.Interop;

/// <summary>
/// Dependency-free converter from Win32 DIB (<c>CF_DIB</c>/<c>CF_DIBV5</c>) payloads to standard RGBA PNG bytes.
/// Supports 24-bpp and 32-bpp BI_RGB and BI_BITFIELDS bitmaps (both bottom-up and top-down).
/// </summary>
internal static class DibPngEncoder
{
    private const uint BiRgb = 0;
    private const uint BiBitfields = 3;
    private const int MaxImageDimension = 16_384;

    private static readonly uint[] Crc32Table = BuildCrc32Table();

    public static byte[]? TryConvertDibToPng(ReadOnlySpan<byte> dibBytes)
    {
        if (dibBytes.Length < 40)
        {
            return null;
        }

        uint headerSize = BinaryPrimitives.ReadUInt32LittleEndian(dibBytes[0..4]);
        if (headerSize < 40 || headerSize > dibBytes.Length)
        {
            return null;
        }

        int width = BinaryPrimitives.ReadInt32LittleEndian(dibBytes[4..8]);
        int rawHeight = BinaryPrimitives.ReadInt32LittleEndian(dibBytes[8..12]);
        ushort planes = BinaryPrimitives.ReadUInt16LittleEndian(dibBytes[12..14]);
        ushort bitCount = BinaryPrimitives.ReadUInt16LittleEndian(dibBytes[14..16]);
        uint compression = BinaryPrimitives.ReadUInt32LittleEndian(dibBytes[16..20]);
        uint clrUsed = BinaryPrimitives.ReadUInt32LittleEndian(dibBytes[32..36]);

        if (planes != 1 || width <= 0 || rawHeight == 0)
        {
            return null;
        }

        bool topDown = rawHeight < 0;
        int height = Math.Abs(rawHeight);
        if (width > MaxImageDimension || height > MaxImageDimension)
        {
            return null;
        }

        if (bitCount != 24 && bitCount != 32)
        {
            return null;
        }

        if (compression != BiRgb && compression != BiBitfields)
        {
            return null;
        }

        int maskOffset = (int)headerSize;
        uint rMask = 0x00FF0000;
        uint gMask = 0x0000FF00;
        uint bMask = 0x000000FF;
        uint aMask = 0xFF000000;

        int pixelOffset = (int)headerSize;
        if (compression == BiBitfields)
        {
            if (headerSize >= 56)
            {
                // BITMAPV4HEADER / BITMAPV5HEADER include channel masks inside the header
                rMask = BinaryPrimitives.ReadUInt32LittleEndian(dibBytes[40..44]);
                gMask = BinaryPrimitives.ReadUInt32LittleEndian(dibBytes[44..48]);
                bMask = BinaryPrimitives.ReadUInt32LittleEndian(dibBytes[48..52]);
                aMask = BinaryPrimitives.ReadUInt32LittleEndian(dibBytes[52..56]);
            }
            else if (maskOffset + 12 <= dibBytes.Length)
            {
                rMask = BinaryPrimitives.ReadUInt32LittleEndian(dibBytes[maskOffset..(maskOffset + 4)]);
                gMask = BinaryPrimitives.ReadUInt32LittleEndian(dibBytes[(maskOffset + 4)..(maskOffset + 8)]);
                bMask = BinaryPrimitives.ReadUInt32LittleEndian(dibBytes[(maskOffset + 8)..(maskOffset + 12)]);
                aMask = 0;
                pixelOffset += 12;
            }
            else
            {
                return null;
            }
        }

        if (clrUsed > 0 && headerSize == 40)
        {
            long paletteBytes = (long)clrUsed * 4L;
            if (pixelOffset + paletteBytes <= dibBytes.Length)
            {
                pixelOffset += (int)paletteBytes;
            }
        }

        int bytesPerPixel = bitCount / 8;
        int srcStride = ((width * bytesPerPixel) + 3) & ~3;
        long neededBytes = (long)pixelOffset + ((long)srcStride * height);
        if (neededBytes > dibBytes.Length)
        {
            return null;
        }

        // Convert to PNG raw scanlines: 1 filter byte (0 = None) + width * 4 (RGBA)
        int rawScanlineLen = 1 + (width * 4);
        byte[] rawPixels = new byte[rawScanlineLen * height];

        bool hasExplicitAlpha = false;
        if (bitCount == 32 && compression == BiRgb)
        {
            // Check whether alpha channel carries any non-zero data; Windows GDI often leaves alpha=0 for opaque DIBs
            for (int y = 0; y < height && !hasExplicitAlpha; y++)
            {
                int srcRow = pixelOffset + (y * srcStride);
                for (int x = 0; x < width; x++)
                {
                    if (dibBytes[srcRow + (x * 4) + 3] != 0)
                    {
                        hasExplicitAlpha = true;
                        break;
                    }
                }
            }
        }
        else if (bitCount == 32 && compression == BiBitfields && aMask != 0)
        {
            hasExplicitAlpha = true;
        }

        int rShift = TrailingZeroCount(rMask);
        int gShift = TrailingZeroCount(gMask);
        int bShift = TrailingZeroCount(bMask);
        int aShift = TrailingZeroCount(aMask);

        for (int y = 0; y < height; y++)
        {
            int srcY = topDown ? y : (height - 1 - y);
            int srcRow = pixelOffset + (srcY * srcStride);
            int dstRow = y * rawScanlineLen;
            rawPixels[dstRow] = 0; // PNG filter type: None

            int dst = dstRow + 1;
            if (bitCount == 24)
            {
                for (int x = 0; x < width; x++)
                {
                    int p = srcRow + (x * 3);
                    rawPixels[dst++] = dibBytes[p + 2]; // R
                    rawPixels[dst++] = dibBytes[p + 1]; // G
                    rawPixels[dst++] = dibBytes[p];     // B
                    rawPixels[dst++] = 255;             // A
                }
            }
            else if (compression == BiRgb)
            {
                for (int x = 0; x < width; x++)
                {
                    int p = srcRow + (x * 4);
                    rawPixels[dst++] = dibBytes[p + 2];
                    rawPixels[dst++] = dibBytes[p + 1];
                    rawPixels[dst++] = dibBytes[p];
                    rawPixels[dst++] = hasExplicitAlpha ? dibBytes[p + 3] : (byte)255;
                }
            }
            else
            {
                for (int x = 0; x < width; x++)
                {
                    uint pixel = BinaryPrimitives.ReadUInt32LittleEndian(dibBytes[(srcRow + (x * 4))..]);
                    rawPixels[dst++] = (byte)((pixel & rMask) >> rShift);
                    rawPixels[dst++] = (byte)((pixel & gMask) >> gShift);
                    rawPixels[dst++] = (byte)((pixel & bMask) >> bShift);
                    rawPixels[dst++] = hasExplicitAlpha ? (byte)((pixel & aMask) >> aShift) : (byte)255;
                }
            }
        }

        return EncodeRgbaPng(width, height, rawPixels);
    }

    public static byte[] EncodeRgbaPng(int width, int height, byte[] filteredScanlines)
    {
        using var output = new MemoryStream();
        // PNG signature
        output.Write([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);

        // IHDR
        Span<byte> ihdr = stackalloc byte[13];
        BinaryPrimitives.WriteInt32BigEndian(ihdr[0..4], width);
        BinaryPrimitives.WriteInt32BigEndian(ihdr[4..8], height);
        ihdr[8] = 8; // bit depth
        ihdr[9] = 6; // color type: Truecolor with alpha (RGBA)
        ihdr[10] = 0; // compression
        ihdr[11] = 0; // filter
        ihdr[12] = 0; // interlace
        WriteChunk(output, "IHDR"u8, ihdr);

        // IDAT (zlib compressed)
        using var idatStream = new MemoryStream();
        using (var zlib = new ZLibStream(idatStream, CompressionLevel.Fastest, leaveOpen: true))
        {
            zlib.Write(filteredScanlines, 0, filteredScanlines.Length);
        }
        WriteChunk(output, "IDAT"u8, idatStream.ToArray());

        // IEND
        WriteChunk(output, "IEND"u8, ReadOnlySpan<byte>.Empty);

        return output.ToArray();
    }

    private static void WriteChunk(Stream output, ReadOnlySpan<byte> type, ReadOnlySpan<byte> data)
    {
        Span<byte> lenBuf = stackalloc byte[4];
        BinaryPrimitives.WriteInt32BigEndian(lenBuf, data.Length);
        output.Write(lenBuf);
        output.Write(type);
        output.Write(data);

        uint crc = ComputeCrc32(type, data);
        Span<byte> crcBuf = stackalloc byte[4];
        BinaryPrimitives.WriteUInt32BigEndian(crcBuf, crc);
        output.Write(crcBuf);
    }

    private static uint ComputeCrc32(ReadOnlySpan<byte> type, ReadOnlySpan<byte> data)
    {
        uint crc = 0xFFFF_FFFF;
        for (int i = 0; i < type.Length; i++)
        {
            crc = Crc32Table[(crc ^ type[i]) & 0xFF] ^ (crc >> 8);
        }
        for (int i = 0; i < data.Length; i++)
        {
            crc = Crc32Table[(crc ^ data[i]) & 0xFF] ^ (crc >> 8);
        }
        return crc ^ 0xFFFF_FFFF;
    }

    private static uint[] BuildCrc32Table()
    {
        var table = new uint[256];
        for (uint n = 0; n < 256; n++)
        {
            uint c = n;
            for (int k = 0; k < 8; k++)
            {
                c = (c & 1) != 0 ? 0xEDB8_8320U ^ (c >> 1) : c >> 1;
            }
            table[n] = c;
        }
        return table;
    }

    private static int TrailingZeroCount(uint mask)
    {
        if (mask == 0)
        {
            return 0;
        }
        return System.Numerics.BitOperations.TrailingZeroCount(mask);
    }
}
