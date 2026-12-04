using System.Collections.ObjectModel;
using PressInsert.App.Infrastructure;
using PressInsert.App.Services;

namespace PressInsert.App.ViewModels;

public sealed class TemplateVariableFieldViewModel : ObservableObject
{
    private string _value;

    public TemplateVariableFieldViewModel(string name, string initialValue, int index)
    {
        Name = name;
        _value = initialValue;
        Index = index;
    }

    public string Name { get; }
    public int Index { get; }
    public string PlaceholderDisplay => $"{{{{{Name}}}}}";
    public string AutomationId => $"TemplateVarInput_{Name}";

    /// <summary>
    /// Preserves leading/trailing whitespace verbatim per upstream template spec.
    /// </summary>
    public string Value
    {
        get => _value;
        set => SetProperty(ref _value, value ?? string.Empty);
    }
}

public sealed class TemplateVariablesViewModel : ObservableObject
{
    public TemplateVariablesViewModel(
        IReadOnlyList<string> variableNames,
        TemplateSessionMemory sessionMemory,
        string? targetContextTitle = null)
    {
        TargetContextTitle = targetContextTitle;
        for (var i = 0; i < variableNames.Count; i++)
        {
            var name = variableNames[i];
            Fields.Add(new TemplateVariableFieldViewModel(name, sessionMemory.GetOrDefault(name), i));
        }
    }

    public string? TargetContextTitle { get; }

    public ObservableCollection<TemplateVariableFieldViewModel> Fields { get; } = [];

    public IReadOnlyDictionary<string, string> BuildValues()
    {
        var dict = new Dictionary<string, string>(Fields.Count, StringComparer.Ordinal);
        foreach (var field in Fields)
        {
            dict[field.Name] = field.Value;
        }
        return dict;
    }
}
