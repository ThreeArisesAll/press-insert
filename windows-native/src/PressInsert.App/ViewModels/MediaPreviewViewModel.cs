using System.IO;
using System.Windows.Media.Imaging;
using PressInsert.App.Infrastructure;
using PressInsert.App.Services;
using PressInsert.Core.Contracts;

namespace PressInsert.App.ViewModels;

public sealed class MediaPreviewViewModel : ObservableObject
{
    private BitmapSource? _imageSource;
    private double _zoomScale = 1.0;

    public MediaPreviewViewModel(ContentRecord record, ThumbnailLoader thumbnailLoader)
    {
        Record = record;
        FileSubtype = record.ContentType == ContentType.File
            ? ThumbnailLoader.ClassifyFileSubtype(record.FilePath)
            : FileSubtype.Generic;

        if (record.ContentType == ContentType.File && !string.IsNullOrWhiteSpace(record.FilePath))
        {
            FileExists = File.Exists(record.FilePath);
            FileName = Path.GetFileName(record.FilePath);
            if (FileExists)
            {
                try
                {
                    var fi = new FileInfo(record.FilePath);
                    FileSizeDisplay = ThumbnailLoader.FormatFileSize(fi.Length);
                    ModifiedDisplay = fi.LastWriteTime.ToString("yyyy-MM-dd HH:mm:ss");
                }
                catch
                {
                    FileExists = false;
                }
            }
        }
        else
        {
            FileName = record.ContentType == ContentType.Url ? (record.UrlValue ?? "URL") : $"#{record.RapidId}";
        }

        if (IsImageMode && FileExists && !string.IsNullOrWhiteSpace(record.FilePath))
        {
            _ = LoadImageAsync(thumbnailLoader, record.FilePath);
        }
    }

    public ContentRecord Record { get; }
    public FileSubtype FileSubtype { get; }
    public string FileName { get; }
    public string? FilePath => Record.FilePath;
    public bool FileExists { get; }
    public string FileSizeDisplay { get; } = "-";
    public string ModifiedDisplay { get; } = "-";

    public bool IsTextMode => Record.ContentType is ContentType.Text or ContentType.Url;
    public bool IsImageMode => Record.ContentType == ContentType.File && FileSubtype == FileSubtype.Image && FileExists;
    public bool IsVideoMode => Record.ContentType == ContentType.File && FileSubtype == FileSubtype.Video && FileExists;
    public bool IsAudioMode => Record.ContentType == ContentType.File && FileSubtype == FileSubtype.Audio && FileExists;
    public bool IsGenericFileMode => Record.ContentType == ContentType.File && (!FileExists || FileSubtype == FileSubtype.Generic);
    public bool IsMissingFile => Record.ContentType == ContentType.File && !FileExists;
    public bool HasFilePath => Record.ContentType == ContentType.File && !string.IsNullOrWhiteSpace(Record.FilePath);

    public string TextPayload => Record.ContentType == ContentType.Url
        ? (Record.UrlValue ?? string.Empty)
        : (Record.TextValue ?? string.Empty);

    public Uri? MediaUri => HasFilePath && FileExists ? new Uri(Record.FilePath!, UriKind.Absolute) : null;

    public BitmapSource? ImageSource
    {
        get => _imageSource;
        private set => SetProperty(ref _imageSource, value);
    }

    public double ZoomScale
    {
        get => _zoomScale;
        set => SetProperty(ref _zoomScale, Math.Clamp(value, 0.25, 4.0));
    }

    private async Task LoadImageAsync(ThumbnailLoader loader, string path)
    {
        var bmp = await loader.LoadThumbnailAsync(path, decodePixelWidth: 0);
        if (bmp is not null)
        {
            ImageSource = bmp;
        }
    }
}
