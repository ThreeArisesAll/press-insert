using System.Collections.ObjectModel;
using PressInsert.App.Infrastructure;
using PressInsert.Core.Contracts;

namespace PressInsert.App.ViewModels;

public sealed class ContentEditorViewModel : ObservableObject
{
    private readonly IRapidExpressionParser _parser;
    private readonly ITemplateEngine _templateEngine;

    private ContentType _selectedContentType;
    private string _textValue = string.Empty;
    private string _urlValue = string.Empty;
    private string _filePath = string.Empty;
    private string _rapidIdText = string.Empty;
    private string _rapidAlias = string.Empty;
    private string _noteText = string.Empty;
    private string _tagsText = string.Empty;
    private bool _isStarred;
    private string? _aliasValidationError;
    private string? _formValidationError;

    public ContentEditorViewModel(
        IRapidExpressionParser parser,
        ITemplateEngine templateEngine,
        ContentRecord? existingRecord = null)
    {
        _parser = parser;
        _templateEngine = templateEngine;
        ExistingRecord = existingRecord;

        if (existingRecord is not null)
        {
            _selectedContentType = existingRecord.ContentType;
            _textValue = existingRecord.TextValue ?? string.Empty;
            _urlValue = existingRecord.UrlValue ?? string.Empty;
            _filePath = existingRecord.FilePath ?? string.Empty;
            _rapidIdText = existingRecord.RapidId.ToString();
            _rapidAlias = existingRecord.RapidAlias ?? string.Empty;
            _noteText = existingRecord.NoteText ?? string.Empty;
            _tagsText = string.Join(", ", existingRecord.Tags);
            _isStarred = existingRecord.IsStarred;
        }
        else
        {
            _selectedContentType = ContentType.Text;
        }

        RefreshDetectedVariables();
        ValidateAlias();
    }

    public ContentRecord? ExistingRecord { get; }
    public bool IsEditMode => ExistingRecord is not null;
    public bool CanChangeType => !IsEditMode;

    public ObservableCollection<string> DetectedVariables { get; } = [];

    public bool HasDetectedVariables => DetectedVariables.Count > 0;

    public ContentType SelectedContentType
    {
        get => _selectedContentType;
        set
        {
            if (SetProperty(ref _selectedContentType, value))
            {
                OnPropertyChanged(nameof(IsTextType));
                OnPropertyChanged(nameof(IsUrlType));
                OnPropertyChanged(nameof(IsFileType));
                RefreshDetectedVariables();
                FormValidationError = null;
            }
        }
    }

    public bool IsTextType
    {
        get => SelectedContentType == ContentType.Text;
        set { if (value) SelectedContentType = ContentType.Text; }
    }

    public bool IsUrlType
    {
        get => SelectedContentType == ContentType.Url;
        set { if (value) SelectedContentType = ContentType.Url; }
    }

    public bool IsFileType
    {
        get => SelectedContentType == ContentType.File;
        set { if (value) SelectedContentType = ContentType.File; }
    }

    public string TextValue
    {
        get => _textValue;
        set
        {
            if (SetProperty(ref _textValue, value))
            {
                RefreshDetectedVariables();
                FormValidationError = null;
            }
        }
    }

    public string UrlValue
    {
        get => _urlValue;
        set
        {
            if (SetProperty(ref _urlValue, value))
            {
                RefreshDetectedVariables();
                FormValidationError = null;
            }
        }
    }

    public string FilePath
    {
        get => _filePath;
        set
        {
            if (SetProperty(ref _filePath, value))
            {
                FormValidationError = null;
            }
        }
    }

    public string RapidIdText
    {
        get => _rapidIdText;
        set
        {
            if (SetProperty(ref _rapidIdText, value))
            {
                FormValidationError = null;
            }
        }
    }

    public string RapidAlias
    {
        get => _rapidAlias;
        set
        {
            if (SetProperty(ref _rapidAlias, value))
            {
                ValidateAlias();
                FormValidationError = null;
            }
        }
    }

    public string NoteText
    {
        get => _noteText;
        set => SetProperty(ref _noteText, value);
    }

    public string TagsText
    {
        get => _tagsText;
        set => SetProperty(ref _tagsText, value);
    }

    public bool IsStarred
    {
        get => _isStarred;
        set => SetProperty(ref _isStarred, value);
    }

    public string? AliasValidationError
    {
        get => _aliasValidationError;
        private set
        {
            if (SetProperty(ref _aliasValidationError, value))
            {
                OnPropertyChanged(nameof(HasAliasValidationError));
            }
        }
    }

    public bool HasAliasValidationError => !string.IsNullOrEmpty(AliasValidationError);

    public string? FormValidationError
    {
        get => _formValidationError;
        set
        {
            if (SetProperty(ref _formValidationError, value))
            {
                OnPropertyChanged(nameof(HasFormValidationError));
            }
        }
    }

    public bool HasFormValidationError => !string.IsNullOrEmpty(FormValidationError);

    public IReadOnlyList<string> ParseTags()
    {
        if (string.IsNullOrWhiteSpace(TagsText)) return [];
        return TagsText
            .Split([',', '，', ';', '；'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Where(t => t.Length > 0)
            .Select(t => t.Length > PressInsertConstants.MaxTagLength ? t[..PressInsertConstants.MaxTagLength] : t)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .Take(PressInsertConstants.MaxTagsPerContent)
            .ToList();
    }

    public bool TryParseOptionalRapidId(out long? rapidId, out string? error)
    {
        if (string.IsNullOrWhiteSpace(RapidIdText))
        {
            rapidId = null;
            error = null;
            return true;
        }

        if (!long.TryParse(RapidIdText.Trim(), out var parsed) || parsed < 1 || parsed > PressInsertConstants.MaxRapidId)
        {
            rapidId = null;
            error = $"Rapid ID must be an integer between 1 and {PressInsertConstants.MaxRapidId}.";
            return false;
        }

        rapidId = parsed;
        error = null;
        return true;
    }

    public bool ValidateAll()
    {
        ValidateAlias();
        if (HasAliasValidationError)
        {
            FormValidationError = AliasValidationError;
            return false;
        }

        if (!TryParseOptionalRapidId(out _, out var idErr))
        {
            FormValidationError = idErr;
            return false;
        }

        switch (SelectedContentType)
        {
            case ContentType.Text:
                if (string.IsNullOrEmpty(TextValue))
                {
                    FormValidationError = "Text content cannot be empty.";
                    return false;
                }
                if (TextValue.Length > PressInsertConstants.MaxTextLength)
                {
                    FormValidationError = $"Text content exceeds {PressInsertConstants.MaxTextLength} characters.";
                    return false;
                }
                break;

            case ContentType.Url:
                if (string.IsNullOrWhiteSpace(UrlValue))
                {
                    FormValidationError = "URL cannot be empty.";
                    return false;
                }
                break;

            case ContentType.File:
                if (string.IsNullOrWhiteSpace(FilePath))
                {
                    FormValidationError = "File path cannot be empty.";
                    return false;
                }
                break;
        }

        if (NoteText.Length > PressInsertConstants.MaxNoteLength)
        {
            FormValidationError = $"Note exceeds {PressInsertConstants.MaxNoteLength} characters.";
            return false;
        }

        FormValidationError = null;
        return true;
    }

    private void ValidateAlias()
    {
        if (string.IsNullOrWhiteSpace(RapidAlias))
        {
            AliasValidationError = null;
            return;
        }

        AliasValidationError = _parser.IsValidRapidAlias(RapidAlias.Trim(), out var err) ? null : (err ?? "Invalid Rapid Alias.");
    }

    private void RefreshDetectedVariables()
    {
        DetectedVariables.Clear();
        var source = SelectedContentType switch
        {
            ContentType.Text => TextValue,
            ContentType.Url => UrlValue,
            _ => string.Empty,
        };

        if (!string.IsNullOrEmpty(source))
        {
            foreach (var v in _templateEngine.ExtractVariables(source))
            {
                DetectedVariables.Add(v);
            }
        }
        OnPropertyChanged(nameof(HasDetectedVariables));
    }
}
