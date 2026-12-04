using PressInsert.Core.Contracts;
using PressInsert.Core.Media;
using Xunit;

namespace PressInsert.Core.Tests;

public sealed class FileClassificationTests
{
    [Theory]
    [InlineData("photo.PNG", null, FileSubtype.Image)]
    [InlineData("anim.webp", null, FileSubtype.Image)]
    [InlineData("clip.mp4", null, FileSubtype.Video)]
    [InlineData("clip.mkv", null, FileSubtype.Video)]
    [InlineData("song.flac", null, FileSubtype.Audio)]
    [InlineData("doc.pdf", null, FileSubtype.Generic)]
    [InlineData("unknown.bin", "image/png", FileSubtype.Image)]
    [InlineData("unknown.bin", "video/mp4", FileSubtype.Video)]
    [InlineData("unknown.bin", "audio/mpeg", FileSubtype.Audio)]
    public void Classify_MatchesUpstreamSubtypeRules(string path, string? mime, FileSubtype expected)
    {
        Assert.Equal(expected, FileClassification.Classify(path, mime));
    }

    [Theory]
    [InlineData("image.png", "image/png", "png")]
    [InlineData("photo.JPG", "image/jpeg", "jpg")]
    [InlineData("clip.mp4", "video/mp4", "mp4")]
    [InlineData("track.mp3", "audio/mpeg", "mp3")]
    [InlineData("doc.pdf", "application/pdf", "pdf")]
    public void InferMimeAndExtensionFromMime_RoundTrip(string path, string expectedMime, string expectedExt)
    {
        var mime = FileClassification.InferMime(path);
        Assert.Equal(expectedMime, mime);
        Assert.Equal(expectedExt, FileClassification.ExtensionFromMime(mime));
    }

    [Fact]
    public void ComputeFileSha256Hex_AndPathValidation_WorkOnRealFile()
    {
        var tempFile = Path.Combine(Path.GetTempPath(), $"pi-hash-{Guid.NewGuid():N}.txt");
        try
        {
            File.WriteAllText(tempFile, "press-insert");
            var hash1 = FileClassification.ComputeFileSha256Hex(tempFile);
            var hash2 = FileClassification.ComputeSha256Hex("press-insert");
            Assert.Equal(hash2, hash1);
            Assert.True(FileClassification.IsSha256Hex(hash1));

            Assert.Throws<FileNotFoundException>(
                () => FileClassification.ValidateAndCanonicalizeFilePath(tempFile + ".missing"));
        }
        finally
        {
            if (File.Exists(tempFile)) File.Delete(tempFile);
        }
    }
}
