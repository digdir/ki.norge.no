using Umbraco.Cms.Core;
using Umbraco.Cms.Core.Composing;
using Umbraco.Cms.Core.Models;
using Umbraco.Cms.Core.PropertyEditors;
using Umbraco.Cms.Core.Serialization;
using Umbraco.Cms.Core.Services;
using Umbraco.Cms.Core.Services.OperationStatus;
using Umbraco.Cms.Core.Strings;

namespace KiNorge.Cms.Composers;

/// <summary>
/// Creates document types for KI Norge CMS on first boot.
/// Creates both content types and container types (folders with list views).
/// </summary>
public class ContentTypeComposer : ComponentComposer<ContentTypeComponent>
{
}

public class ContentTypeComponent : IAsyncComponent
{
    private readonly IContentTypeService _contentTypeService;
    private readonly IContentService _contentService;
    private readonly IDataTypeService _dataTypeService;
    private readonly IShortStringHelper _shortStringHelper;
    private readonly IRuntimeState _runtimeState;
    private readonly IConfigurationEditorJsonSerializer _configSerializer;
    private readonly PropertyEditorCollection _propertyEditors;

    // Data types (resolved at init time)
    private IDataType _textStringDt = null!;
    private IDataType _urlDt = null!;                 // Lenke / URL: TextBox field that is auto-washed (internal paths) on save
    private IDataType _textAreaDt = null!;
    private IDataType _richTextDt = null!;            // Standard RichText (full toolbar)
    private IDataType _richTextDtRestricted = null!;  // Restricted RichText (no headings, no source editor)
    private IDataType _numericDt = null!;
    private IDataType _mediaPickerDt = null!;
    private IDataType _contentPickerDt = null!;
    private IDataType _calloutVariantDt = null!;
    private IDataType _bakgrunnDropdownDt = null!;    // Color picker (ColorPicker) for the Artikkelhode background
    private IDataType _kolonneDropdownDt = null!;     // 1/2/3/4 columns for eksempel groups
    private IDataType _blockListEksemplerSeksjonerDt = null!;
    private IDataType _trueFalseDt = null!;           // Boolean checkbox
    private IDataType _datePickerDt = null!;          // Date picker

    // Block List data types (created at init time)
    private IDataType _blockListAccordionDt = null!;
    private IDataType _blockListTipsDt = null!;
    private IDataType _blockListArtikkelDt = null!;
    // _blockListSandkasseStegDt + _blockListSandkasseFaqDt: REMOVED 2026-05-04.
    // Sandkasse now uses _blockListArtikkelDt (the same Block List as articles).
    private IDataType _blockListVeiledningKortDt = null!;
    private IDataType _blockListVerktoyKortDt = null!;
    private IDataType _blockListProsessStegItemsDt = null!;
    private IDataType _blockListEksempelDt = null!;
    private IDataType _blockListOmOssDt = null!;
    private IDataType _blockListVeiledningStegDt = null!;
    private IDataType _blockListVeiledningGuideDt = null!;
    private IDataType _blockListForsideDt = null!;
    private IDataType _blockListForsideArtikkelKortDt = null!;
    private IDataType _blockListForsideEksempelKortDt = null!;
    private IDataType _blockListForstaLenkerDt = null!;          // Forstå regelverket: link list (forside)
    private IDataType _blockListArtiklerSeksjonerDt = null!;     // Artikler overview modules

    public ContentTypeComponent(
        IContentTypeService contentTypeService,
        IContentService contentService,
        IDataTypeService dataTypeService,
        IShortStringHelper shortStringHelper,
        IRuntimeState runtimeState,
        IConfigurationEditorJsonSerializer configSerializer,
        PropertyEditorCollection propertyEditors)
    {
        _contentTypeService = contentTypeService;
        _contentService = contentService;
        _dataTypeService = dataTypeService;
        _shortStringHelper = shortStringHelper;
        _runtimeState = runtimeState;
        _configSerializer = configSerializer;
        _propertyEditors = propertyEditors;
    }

    // Run one startup step in isolation. Previously ALL of InitializeAsync was in one try/catch, so
    // an error in one step (e.g. a duplicate "seo" group) swallowed the error and silently skipped
    // EVERYTHING that came after, including the footer setup. Now the error is logged loudly per step and the
    // remaining steps carry on.
    private static void Step(string label, Action step)
    {
        try
        {
            step();
        }
        catch (Exception ex)
        {
            Console.WriteLine($"ContentTypeComposer: STEP '{label}' failed (skipped, the rest continues): {ex.Message}");
        }
    }

    // Common pattern: create the content type if it is missing, otherwise migrate the existing one.
    // Isolated via Step so that one type error does not stop the rest of the setup.
    private void EnsureType(string alias, Action create, Action? migrate = null)
    {
        Step(alias, () =>
        {
            if (_contentTypeService.Get(alias) == null) create();
            else migrate?.Invoke();
        });
    }

    public Task InitializeAsync(bool isRestarting, CancellationToken cancellationToken)
    {
        if (_runtimeState.Level < RuntimeLevel.Run) return Task.CompletedTask;

        // When uSync owns the schema, as in prod and tt02, the composer must not assert content types,
        // otherwise it races the uSync import and gives the types random keys. Without the env var,
        // locally and in CI, the composer builds the schema itself. See docs/cms-composers.md.
        if (string.Equals(Environment.GetEnvironmentVariable("USYNC_OWNS_SCHEMA"), "true", StringComparison.OrdinalIgnoreCase))
        {
            Console.WriteLine("ContentTypeComposer: USYNC_OWNS_SCHEMA=true, skipping schema asserting (uSync owns the schema).");
            return Task.CompletedTask;
        }

        try
        {
            Step("resolveDataTypes", () => ResolveDataTypes());

            // Create each type only if it doesn't already exist
            EnsureType("accordionSection", () => CreateAccordionSectionElement());
            EnsureType("tipItem", () => CreateTipItemElement(), () => MigrateTipItemElement());

            // Article element types
            EnsureType("artikkelTekst", () => CreateArtikkelTekstElement(), () => MigrateArtikkelTekst());
            EnsureType("artikkelInfoBoks", () => CreateArtikkelInfoBoksElement());
            // artikkelHero element type is deprecated (replaced by Artikkelhode top-level fields).
            // Existing seed data may still reference it; renderer handles missing type gracefully.
            EnsureType("artikkelBildeSeksjon", () => CreateArtikkelBildeSeksjonElement(), () => MigrateArtikkelBildeSeksjon());
            EnsureType("artikkelTrekkspill", () => CreateArtikkelTrekkspillElement());
            // Settings element for artikkelTrekkspill — exposes "Innstillinger" tab on each
            // accordion block in the editor. Currently lets the editor split groups via
            // gruppeTittel: when set, that accordion starts a new group with that title.
            EnsureType("artikkelTrekkspillSettings", () => CreateArtikkelTrekkspillSettingsElement());
            EnsureType("artikkelSitat", () => CreateArtikkelSitatElement());
            EnsureType("artikkelCallout", () => CreateArtikkelCalloutElement());
            EnsureType("artikkelFremheving", () => CreateArtikkelFremhevingElement());
            // Prosessteg item must be created before the container (container's Block List references item)
            EnsureType("artikkelProsessStegItem", () => CreateArtikkelProsessStegItemElement());
            // Om Oss seksjon block (replaces standalone omOssSeksjon child content)
            EnsureType("omOssBlokk", () => CreateOmOssBlokkElement());
            // Author and date variants
            EnsureType("artikkelByline", () => CreateArtikkelBylineElement());
            EnsureType("artikkelInnholdFra", () => CreateArtikkelInnholdFraElement());
            EnsureType("artikkelKontaktkort", () => CreateArtikkelKontaktkortElement());

            // Sandkasse element types: REMOVED 2026-05-04 (sandkasseSteg, sandkasseFaq)
            // The new Sandkasse uses the same article block list, so sandkasse-specific
            // step/FAQ element types are gone. Resurrect via git if needed.

            // Veiledning Oversikt element types
            EnsureType("veiledningKort", () => CreateVeiledningKortElement());
            EnsureType("verktoyKort", () => CreateVerktoyKortElement());

            Step("migrateVeiledningKort", () => MigrateVeiledningKort());
            Step("migrateVerktoyKort", () => MigrateVerktoyKort());

            // veiledningInfo's trekkspill field uses the accordion block list data type.
            // On a fresh install CreateBlockListDataTypes() runs further down, so we must
            // make sure the data type exists here. CreateOrGetBlockListDataType is idempotent,
            // so the later call is unaffected. Without this InitializeAsync crashes with
            // "Value cannot be null (Parameter 'dataType')" and 0 content types are seeded.
            Step("blockListAccordion", () => _blockListAccordionDt = CreateOrGetBlockListDataType(
                "Block List - Accordion Sections", "accordionSection"));

            EnsureType("veiledningTekst", () => CreateVeiledningTekstElement());
            EnsureType("veiledningInfo", () => CreateVeiledningInfoElement());
            EnsureType("veiledningEksempel", () => CreateVeiledningEksempelElement());
            EnsureType("veiledningObs", () => CreateVeiledningObsElement());
            EnsureType("veiledningTrekkspill", () => CreateVeiledningTrekkspillElement());

            EnsureType("eksempelFeatured", () => CreateEksempelFeaturedElement());
            EnsureType("eksempelGruppe", () => CreateEksempelGruppeElement());
            EnsureType("eksempelRelatert", () => CreateEksempelRelatertElement());
            EnsureType("eksempelKontakt", () => CreateEksempelKontaktElement());

            // Artikler overview modules (mirror the eksempel modules). MUST be created before
            // CreateBlockListDataTypes(), which builds _blockListArtiklerSeksjonerDt.
            EnsureType("artikkelFeatured", () => CreateArtikkelFeaturedElement());
            EnsureType("artikkelGruppe", () => CreateArtikkelGruppeElement());
            EnsureType("artikkelRelatert", () => CreateArtikkelRelatertElement());

            // Forside modules (block list)
            // The card element types and their block list data types MUST be created/resolved BEFORE
            // the forside sections (forsideAktuelt/forsideLaerAvAndre) that reference them.
            // Otherwise _blockListForside*Dt is null when the section is built -> the whole
            // InitializeAsync crashes with "Value cannot be null (Parameter 'dataType')"
            // and 0 content types are seeded (fresh install / CI).
            EnsureType("forsideArtikkelKort", () => CreateForsideArtikkelKortElement());
            EnsureType("forsideEksempelKort", () => CreateForsideEksempelKortElement());
            EnsureType("forsideForstaLenke", () => CreateForsideForstaLenkeElement());
            Step("blockListForsideArtikkelKort", () => _blockListForsideArtikkelKortDt = CreateOrGetBlockListDataType(
                "Block List - Forside Artikkelkort", "forsideArtikkelKort"));
            Step("blockListForsideEksempelKort", () => _blockListForsideEksempelKortDt = CreateOrGetBlockListDataType(
                "Block List - Forside Eksempelkort", "forsideEksempelKort"));
            Step("blockListForstaLenker", () => _blockListForstaLenkerDt = CreateOrGetBlockListDataType(
                "Block List - Forside Forstå Lenker", "forsideForstaLenke"));

            EnsureType("forsideHero", () => CreateForsideHeroElement());
            EnsureType("forsideAktuelt", () => CreateForsideAktueltElement());
            EnsureType("forsideArrangementer", () => CreateForsideArrangementerElement());
            EnsureType("forsideVeiledning", () => CreateForsideVeiledningElement());
            EnsureType("forsideLaerAvAndre", () => CreateForsideLaerAvAndreElement());
            EnsureType("forsideSandkasse", () => CreateForsideSandkasseElement());
            EnsureType("forsideForstaRegelverket", () => CreateForsideForstaRegelverketElement());

            Step("createBlockListDataTypes", () => CreateBlockListDataTypes());

            // Add kort/lenketekst/lenkeUrl to existing forside element types.
            // Must run after _blockListForsideArtikkelKortDt/_blockListForsideEksempelKortDt are set.
            Step("migrateForsideKortFelter", () => MigrateForsideKortFelter());

            // Relabel/retype/default texts + arrangement/veiledning pickers on existing modules.
            Step("migrateForsideModuler", () => MigrateForsideModuler());

            // New fields on existing module element types (eksempel ingress/tags, aktuelt fremhevet).
            Step("migrateModulFelter", () => MigrateModulFelter());

            Step("migrateVeiledningElementNames", () => MigrateVeiledningElementNames());
            Step("migrateVeiledningObsRemoveVariant", () => MigrateVeiledningObsRemoveVariant());
            Step("migrateVeiledningInfo", () => MigrateVeiledningInfo());

            // Prosessteg container depends on _blockListProsessStegItemsDt being created above
            EnsureType("artikkelProsessteg", () => CreateArtikkelProsessStegElement());

            // After all element types are created, refresh the Artikkel block list to include
            // any modules that didn't exist when CreateBlockListDataTypes() ran.
            Step("refreshArtikkelInnhold", () => RefreshMultiBlockListAllowedModules("Block List - Artikkel Innhold", BaseArticleModules));

            // Refresh Case block list too
            Step("refreshEksempelInnhold", () => RefreshMultiBlockListAllowedModules("Block List - Eksempel Innhold", EksempelModules));

            Step("refreshVeiledningSteg", () => RefreshMultiBlockListAllowedModules("Block List - Veiledning Steg", VeiledningStegModules));
            Step("refreshVeiledningGuide", () => RefreshMultiBlockListAllowedModules("Block List - Veiledning Guide", VeiledningGuideModules));
            Step("refreshForsideSeksjoner", () => RefreshMultiBlockListAllowedModules("Block List - Forside Seksjoner", ForsideModules));

            // One-shot removal of legacy CTs that are no longer part of the product
            // (FAQ, KI-ordbok, Merkelapper, veiledningOversikt). Runs early so containers
            // are gone before the rest of the bootstrap tries to reference them.
            Step("migrateRemoveLegacyCleanup", () => MigrateRemoveLegacyCleanup());

            Step("artikkel", () => { if (_contentTypeService.Get("artikkel") == null) CreateArtikkel(); });
            Step("migrateArtikkelType", () => MigrateArtikkelType());

            // Caser → Eksempler all-in: drop legacy case/caser + the old skeleton eksempel
            // before recreating eksempel + eksempler with artikkel-like structure.
            Step("migrateCaserToEksempler", () => MigrateCaserToEksempler());

            Step("side", () => { if (_contentTypeService.Get("side") == null) CreateSide(); });
            Step("migrateSide", () => MigrateSide());

            EnsureType("eksempel", () => CreateEksempel());

            Step("veiledningGuide", () => { if (_contentTypeService.Get("veiledningGuide") == null) CreateVeiledningGuide(); });
            Step("migrateVeiledningGuideEditorLayout", () => MigrateVeiledningGuideEditorLayout());
            Step("migrateVeiledningGuideStegtitler", () => MigrateVeiledningGuideStegtitler());
            Step("migrateVeiledningGuideInnhold", () => MigrateVeiledningGuideInnhold());
            Step("veiledningSteg", () => { if (_contentTypeService.Get("veiledningSteg") == null) CreateVeiledningSteg(); });
            Step("migrateVeiledningSteg", () => MigrateVeiledningSteg());
            Step("stegartikkel", () => { if (_contentTypeService.Get("stegartikkel") == null) CreateStegartikkel(); });
            Step("migrateVeiledningStegAllowedChildren", () => MigrateVeiledningStegAllowedChildren());
            Step("enkelVeiledning", () => { if (_contentTypeService.Get("enkelVeiledning") == null) CreateEnkelVeiledning(); });
            EnsureType("forside", () => CreateForside(), () => MigrateForside());
            EnsureType("omOssSeksjon", () => CreateOmOssSeksjon());
            EnsureType("omOss", () => CreateOmOss(), () => MigrateOmOss());
            EnsureType("sandkasse", () => CreateSandkasse(), () => MigrateSandkasse());

            // Farge (bakgrunn) only on the rich article template (artikkel + eksempel), Lars 2026-06-05.
            // Ensures the field there and removes it from the simple page types.
            Step("enforceBakgrunnScope", () => EnforceBakgrunnScope());

            Step("ensureInnholdsfortegnelse", () => EnsureInnholdsfortegnelse());
            Step("ensureErNynorsk", () => EnsureErNynorsk());

            // Slug not mandatory on rich templates (auto from tittel on save, ContentSlugHandler).
            Step("ensureSlugOptional", () => EnsureSlugOptional());

            // Create container types if missing
            Step("artikler", () => { if (_contentTypeService.Get("artikler") == null) CreateArtiklerOversikt(); });
            Step("migrateArtiklerToOversikt", () => MigrateArtiklerToOversikt());
            Step("siderContainer", () => CreateContainerIfMissing("sider", "Andre sider", "icon-folder", "side"));
            Step("migrateSiderToAndreSider", () => MigrateSiderToAndreSider());
            Step("lockSiderContainer", () => LockSiderContainer());
            Step("eksempler", () => { if (_contentTypeService.Get("eksempler") == null) CreateEksemplerOversikt(); });
            Step("migrateEksemplerOversikt", () => MigrateEksemplerOversikt());
            Step("veiledningerContainer", () =>
            {
                if (_contentTypeService.Get("veiledninger") == null)
                {
                    var guideType = _contentTypeService.Get("veiledningGuide");
                    if (guideType != null)
                    {
                        var ct = new ContentType(_shortStringHelper, -1)
                        {
                            Alias = "veiledninger",
                            Name = "Veiledning",
                            Icon = "icon-book-alt",
                            AllowedAsRoot = true,
                        };
                        ct.AllowedContentTypes = new[]
                        {
                            new ContentTypeSort(guideType.Key, 0, guideType.Alias)
                        };
                        SaveContentType(ct);
                    }
                }
            });
            Step("migrateVeiledningerContainer", () => MigrateVeiledningerContainer());
            Step("migrateVeiledningGuideAllowedChildren", () => MigrateVeiledningGuideAllowedChildren());
            Step("addOversiktFieldsToVeiledninger", () => AddOversiktFieldsToVeiledninger());

            EnsureType("kalenderhendelse", () => CreateKalenderhendelse(), () => MigrateKalenderhendelse());
            EnsureType("kalender", () => CreateKalender());

            Step("globaleInnstillinger", () => { if (_contentTypeService.Get("globaleInnstillinger") == null) CreateGlobaleInnstillinger(); });
            Step("migrateGlobaleInnstillinger", () => MigrateGlobaleInnstillinger());

            // Repoint manual link fields to the "Lenke / URL" data type so they are auto-washed
            // (UrlFieldWashHandler). Runs last, when all content types exist.
            Step("repointUrlFields", () => RepointUrlFields());

            // RichText data types are ensured by ResolveDataTypes() at the very start of this method.
            // Standard + Restricted variants get correct toolbar+extensions config every startup.
            // No need to call again here.
        }
        catch (Exception ex)
        {
            Console.WriteLine($"ContentTypeComposer: {ex.Message}");
        }
        return Task.CompletedTask;
    }

    public Task TerminateAsync(bool isRestarting, CancellationToken cancellationToken) => Task.CompletedTask;

    private void ResolveDataTypes()
    {
        _textStringDt = FindDataType(Constants.PropertyEditors.Aliases.TextBox);
        _urlDt = CreateOrGetUrlTextBox();
        _textAreaDt = FindDataType(Constants.PropertyEditors.Aliases.TextArea);
        // RichText: ensure both standard and restricted variants exist with correct config.
        // Toolbar/extension configs live in StandardToolbar/StandardExtensions and
        // RestrictedToolbar/RestrictedExtensions constants near EnsureRichTextDataTypes().
        EnsureRichTextDataTypes();
        _richTextDt = FindRichTextByName(StandardRichTextName);
        _richTextDtRestricted = FindRichTextByName(RestrictedRichTextName);
        _numericDt = FindDataType(Constants.PropertyEditors.Aliases.Integer);
        _mediaPickerDt = FindDataType(Constants.PropertyEditors.Aliases.MediaPicker3);
        _contentPickerDt = FindDataType(Constants.PropertyEditors.Aliases.ContentPicker);
        _calloutVariantDt = CreateOrGetCalloutVariantDropdown();
        _bakgrunnDropdownDt = CreateOrGetBakgrunnFargevelger();
        _kolonneDropdownDt = CreateOrGetKolonneDropdown();
        _trueFalseDt = FindDataType(Constants.PropertyEditors.Aliases.Boolean);
        _datePickerDt = FindDataTypeByName(Constants.PropertyEditors.Aliases.DateTime, "Date Picker");
    }

    // Wrappers for the obsolete service methods (GetByEditorAlias, Save and Delete are
    // removed in Umbraco 18). The composer runs synchronously, so the async replacements
    // are awaited with GetAwaiter().GetResult(). Each wrapper keeps the old method's
    // behaviour on failure, so the composer does exactly what it did before.
    private IEnumerable<IDataType> DataTypesByEditor(string editorAlias) =>
        _dataTypeService.GetByEditorAliasAsync(editorAlias).GetAwaiter().GetResult();

    // The old Save returned silently when a notification handler cancelled the save, and
    // threw on anything else. CreateAsync and UpdateAsync run the same steps as Save.
    private void SaveContentType(IContentType contentType)
    {
        var attempt = (contentType.HasIdentity
                ? _contentTypeService.UpdateAsync(contentType, Constants.Security.SuperUserKey)
                : _contentTypeService.CreateAsync(contentType, Constants.Security.SuperUserKey))
            .GetAwaiter().GetResult();
        if (!attempt.Success && attempt.Result != ContentTypeOperationStatus.CancelledByNotification)
        {
            throw new InvalidOperationException($"Could not save content type '{contentType.Alias}': {attempt.Result}");
        }
    }

    // The old Save threw only on an empty or too long name, and ignored every other failure
    // (Umbraco logs an invalid configuration itself).
    private void SaveDataType(IDataType dataType)
    {
        var attempt = (dataType.HasIdentity
                ? _dataTypeService.UpdateAsync(dataType, Constants.Security.SuperUserKey)
                : _dataTypeService.CreateAsync(dataType, Constants.Security.SuperUserKey))
            .GetAwaiter().GetResult();
        if (attempt.Success) return;
        if (attempt.Status == DataTypeOperationStatus.InvalidName)
        {
            throw new ArgumentException($"Cannot save data type with an invalid name: '{dataType.Name}'");
        }
        Console.WriteLine($"ContentTypeComposer: could not save data type '{dataType.Name}': {attempt.Status}");
    }

    // The old Delete ignored the result.
    private void DeleteDataType(IDataType dataType)
    {
        var attempt = _dataTypeService.DeleteAsync(dataType.Key, Constants.Security.SuperUserKey).GetAwaiter().GetResult();
        if (!attempt.Success)
        {
            Console.WriteLine($"ContentTypeComposer: could not delete data type '{dataType.Name}': {attempt.Status}");
        }
    }

    private IDataType FindDataTypeByName(string editorAlias, string name)
    {
        return DataTypesByEditor(editorAlias).FirstOrDefault(dt => dt.Name == name)
            ?? DataTypesByEditor(editorAlias).FirstOrDefault()
            ?? throw new InvalidOperationException($"No DataType found for editor {editorAlias}");
    }

    private IDataType FindRichTextByName(string name)
    {
        return DataTypesByEditor(Constants.PropertyEditors.Aliases.RichText)
            .FirstOrDefault(dt => dt.Name == name)
            ?? throw new InvalidOperationException($"RichText data type '{name}' not found after EnsureRichTextDataTypes");
    }

    private IDataType CreateOrGetBakgrunnFargevelger()
    {
        // Color picker (ColorPicker) with labels: the editor sees both the color swatch and the name, and avoids
        // the dropdown's empty first row. Hex matches the DS surface tokens the frontend uses
        // (bakgrunnSurface): Accent #e9c0c8, Brand 1 #dfc2d4, Brand 2 #e2d8d2.
        // IMPORTANT: the ColorPicker validator requires "items" to be JSON (not a CLR object[]),
        // otherwise the data type fails with InvalidConfiguration. So build a JsonNode.
        System.Text.Json.Nodes.JsonNode BuildItems() => System.Text.Json.Nodes.JsonNode.Parse(
            System.Text.Json.JsonSerializer.Serialize(new[]
            {
                new { value = "e9c0c8", label = "Accent" },
                new { value = "dfc2d4", label = "Brand 1" },
                new { value = "e2d8d2", label = "Brand 2" },
            }))!;

        var existing = DataTypesByEditor(Constants.PropertyEditors.Aliases.ColorPicker)
            .FirstOrDefault(dt => dt.Name == "Artikkelhode Bakgrunnsfarge");
        if (existing != null)
        {
            var cfg = existing.ConfigurationData ?? new Dictionary<string, object>();
            cfg["items"] = BuildItems();
            cfg["useLabel"] = true;
            existing.ConfigurationData = cfg;
            var upd = _dataTypeService.UpdateAsync(existing, Constants.Security.SuperUserKey).GetAwaiter().GetResult();
            return upd.Success ? upd.Result! : existing;
        }

        var editor = _propertyEditors[Constants.PropertyEditors.Aliases.ColorPicker]
            ?? throw new InvalidOperationException("ColorPicker editor not found");

        var dt = new DataType(editor, _configSerializer)
        {
            Name = "Artikkelhode Bakgrunnsfarge",
            DatabaseType = ValueStorageType.Nvarchar,
            EditorUiAlias = "Umb.PropertyEditorUi.ColorPicker",
            ConfigurationData = new Dictionary<string, object>
            {
                ["useLabel"] = true,
                ["items"] = BuildItems(),
            },
        };
        var res = _dataTypeService.CreateAsync(dt, Constants.Security.SuperUserKey).GetAwaiter().GetResult();
        return res.Success ? res.Result! : dt;
    }

    private IDataType CreateOrGetKolonneDropdown()
    {
        var existing = DataTypesByEditor(Constants.PropertyEditors.Aliases.DropDownListFlexible)
            .FirstOrDefault(dt => dt.Name == "Eksempel-gruppe Kolonner");
        if (existing != null) return existing;

        var editor = _propertyEditors[Constants.PropertyEditors.Aliases.DropDownListFlexible]
            ?? throw new InvalidOperationException("DropDownListFlexible editor not found");

        var dt = new DataType(editor, _configSerializer)
        {
            Name = "Eksempel-gruppe Kolonner",
            DatabaseType = ValueStorageType.Nvarchar,
            EditorUiAlias = "Umb.PropertyEditorUi.Dropdown",
            ConfigurationData = new Dictionary<string, object>
            {
                ["items"] = new[] { "1", "2", "3", "4" },
            },
        };
        SaveDataType(dt);
        return dt;
    }

    private IDataType CreateOrGetCalloutVariantDropdown()
    {
        var existing = DataTypesByEditor(Constants.PropertyEditors.Aliases.DropDownListFlexible)
            .FirstOrDefault(dt => dt.Name == "Callout Variant");
        if (existing != null) return existing;

        var editor = _propertyEditors[Constants.PropertyEditors.Aliases.DropDownListFlexible]
            ?? throw new InvalidOperationException("DropDownListFlexible editor not found");

        var dt = new DataType(editor, _configSerializer)
        {
            Name = "Callout Variant",
            DatabaseType = ValueStorageType.Nvarchar,
            EditorUiAlias = "Umb.PropertyEditorUi.Dropdown",
            ConfigurationData = new Dictionary<string, object>
            {
                ["items"] = new[] { "info", "obs", "advarsel", "suksess" },
            },
        };
        SaveDataType(dt);
        return dt;
    }

    // Reusable "Lenke / URL" field: a plain TextBox, but its own data type so that
    // UrlFieldWashHandler can recognize it and wash internal paths on save.
    // External URLs (http..., mailto:, bare domain etc.) are left untouched by the washer.
    // Use this data type on every field where an editor types in a link.
    private IDataType CreateOrGetUrlTextBox()
    {
        const string name = "Lenke / URL";
        var existing = DataTypesByEditor(Constants.PropertyEditors.Aliases.TextBox)
            .FirstOrDefault(dt => dt.Name == name);
        if (existing != null) return existing;

        var editor = _propertyEditors[Constants.PropertyEditors.Aliases.TextBox]
            ?? throw new InvalidOperationException("TextBox editor not found");

        var dt = new DataType(editor, _configSerializer)
        {
            Name = name,
            DatabaseType = ValueStorageType.Nvarchar,
            EditorUiAlias = "Umb.PropertyEditorUi.TextBox",
            ConfigurationData = new Dictionary<string, object>(),
        };
        SaveDataType(dt);
        return dt;
    }

    // Fields where editors type in a link by hand. Repointed to the "Lenke / URL" data type
    // so they are washed automatically (UrlFieldWashHandler). Content pickers and slug are left out.
    // New URL fields: use _urlDt directly in the Create method, or add them here.
    private static readonly (string ContentType, string Property)[] UrlFields =
    {
        ("kalenderhendelse", "lenke"),
        ("kalenderhendelse", "digdirLenke"),
        ("forsideHero", "lenkeUrl"),
        ("forsideAktuelt", "lenkeUrl"),
        ("forsideArrangementer", "lenkeUrl"),
        ("forsideVeiledning", "lenkeUrl"),
        ("forsideLaerAvAndre", "lenkeUrl"),
        ("forsideSandkasse", "lenkeUrl"),
        ("artikkelInfoBoks", "lesMerUrl"),
        ("veiledningInfo", "lesMerUrl"),
        ("veiledningKort", "url"),
        ("verktoyKort", "url"),
        ("globaleInnstillinger", "footerLenke1Url"),
        ("globaleInnstillinger", "footerLenke2Url"),
        ("globaleInnstillinger", "footerLenke3Url"),
        ("globaleInnstillinger", "footerLenke4Url"),
        ("globaleInnstillinger", "footerLenke5Url"),
        ("globaleInnstillinger", "footerLenke6Url"),
    };

    // Repoints existing link fields from a plain TextBox to the "Lenke / URL" data type.
    // TextBox -> TextBox (same Nvarchar storage), so saved values are untouched.
    // Idempotent: skips fields that already point correctly.
    private void RepointUrlFields()
    {
        foreach (var (ctAlias, propAlias) in UrlFields)
        {
            var ct = _contentTypeService.Get(ctAlias);
            var prop = ct?.PropertyTypes.FirstOrDefault(p => p.Alias == propAlias);
            if (ct == null || prop == null) continue;
            if (prop.DataTypeKey == _urlDt.Key) continue;

            prop.DataTypeId = _urlDt.Id;
            prop.DataTypeKey = _urlDt.Key;
            prop.ValueStorageType = _urlDt.DatabaseType;
            SaveContentType(ct);
            Console.WriteLine($"ContentTypeComposer: repointed {ctAlias}.{propAlias} to the 'Lenke / URL' data type");
        }
    }

    private IDataType FindDataType(string editorAlias)
    {
        var dts = DataTypesByEditor(editorAlias);
        var dt = dts.FirstOrDefault();
        if (dt == null) throw new InvalidOperationException($"No DataType found for editor {editorAlias}");
        return dt;
    }

    private PropertyType Prop(string alias, string name, IDataType dataType,
        bool mandatory = false, string? description = null, int sortOrder = 0)
    {
        return new PropertyType(_shortStringHelper, dataType)
        {
            Alias = alias,
            Name = name,
            Description = description,
            Mandatory = mandatory,
            SortOrder = sortOrder,
        };
    }

    // --- Element types for Block Lists ---

    private IContentType CreateAccordionSectionElement()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "accordionSection",
            Name = "Accordion Section",
            Description = "Legacy trekkspill-element. Bruk Trekkspill-modulen i artikkel-innhold i stedet.",
            Icon = "icon-list",
            IsElement = true,
        };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("title", "Tittel", _textStringDt, mandatory: true, description: "Synlig tittel på trekkspillet (klikkes for å åpne)"), "innhold");
        ct.AddPropertyType(Prop("body", "Innhold", _richTextDt, description: "Innhold som vises når trekkspillet åpnes"), "innhold");
        SaveContentType(ct);
        return ct;
    }

    private IContentType CreateTipItemElement()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "tipItem",
            Name = "Tips",
            Description = "Et tips-kort. Brukes i tre-tips-seksjonen på forsiden.",
            Icon = "icon-lightbulb",
            IsElement = true,
        };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("tipsTitle", "Tittel", _textStringDt, mandatory: true, description: "Kort, presis tittel — vises som overskrift på tipset"), "innhold");
        ct.AddPropertyType(Prop("tipsTekst", "Tekst", _richTextDt, description: "1-3 setninger som forklarer tipset"), "innhold");
        ct.AddPropertyType(Prop("tipsBilde", "Bilde", _mediaPickerDt, description: "Valgfritt illustrasjonsbilde"), "innhold");
        SaveContentType(ct);
        return ct;
    }

    private void MigrateTipItemElement()
    {
        var ct = _contentTypeService.Get("tipItem");
        if (ct == null) return;
        if (ct.PropertyTypeExists("tipsBilde")) return;
        ct.AddPropertyType(Prop("tipsBilde", "Bilde", _mediaPickerDt), "innhold");
        SaveContentType(ct);
    }

    // --- Article element types ---

    private IContentType CreateArtikkelTekstElement()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "artikkelTekst",
            Name = "Brødtekst",
            Description = "Rik tekstblokk med overskrifter (H2/H3/H4), lister, lenker, fet, kursiv og blockquote",
            Icon = "icon-edit",
            IsElement = true,
        };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("innhold", "Innhold", _richTextDt), "innhold");
        SaveContentType(ct);
        return ct;
    }

    private void MigrateArtikkelTekst()
    {
        var ct = _contentTypeService.Get("artikkelTekst");
        if (ct == null) return;
        if (ct.Name == "Brødtekst") return;

        ct.Name = "Brødtekst";
        ct.Description = "Rik tekstblokk med overskrifter (H2/H3/H4), lister, lenker, fet, kursiv og blockquote";
        SaveContentType(ct);
    }

    private IContentType CreateArtikkelInfoBoksElement()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "artikkelInfoBoks",
            Name = "Artikkel Infoboks",
            Description = "Blå infoboks (#e5f2f7 bakgrunn)",
            Icon = "icon-info",
            IsElement = true,
        };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("tittel", "Tittel", _textStringDt), "innhold");
        ct.AddPropertyType(Prop("innhold", "Innhold", _richTextDt, mandatory: true), "innhold");
        SaveContentType(ct);
        return ct;
    }

    // CreateArtikkelHeroElement removed — replaced by Artikkelhode top-level fields on artikkel/case.

    private IContentType CreateArtikkelTrekkspillElement()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "artikkelTrekkspill",
            Name = "Trekkspill",
            Description = "Klikkbar tittel som åpner skjult innhold under. Bra for bonus-info, ofte stilte spørsmål, eller detaljer leseren kan hoppe over.",
            Icon = "icon-list",
            IsElement = true,
        };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("tittel", "Tittel", _textStringDt, mandatory: true), "innhold");
        ct.AddPropertyType(Prop("innhold", "Innhold", _richTextDt, mandatory: true), "innhold");
        SaveContentType(ct);
        return ct;
    }

    /// <summary>
    /// Settings element shown as the "Innstillinger" tab on each Trekkspill block in the
    /// editor. Currently exposes one optional field: gruppeTittel. When set on a trekkspill,
    /// the frontend renderer treats that block as the START of a new group with that title.
    /// Adjacent trekkspill blocks without gruppeTittel join the current group. Default
    /// behavior (all empty) = a single untitled group of all consecutive trekkspill, which
    /// matches the existing auto-grouping behavior.
    /// </summary>
    private IContentType CreateArtikkelTrekkspillSettingsElement()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "artikkelTrekkspillSettings",
            Name = "Trekkspill — innstillinger",
            Description = "Per-trekkspill innstillinger. Vises som egen tab i blokk-editoren.",
            Icon = "icon-settings",
            IsElement = true,
        };
        ct.AddPropertyGroup("gruppe", "Gruppering");
        ct.AddPropertyType(Prop("gruppeTittel", "Gruppe-tittel", _textStringDt,
            description: "Hvis satt: dette trekkspillet starter en ny gruppe med denne tittelen. La stå tom for at trekkspillet skal slå seg sammen med trekkspill rett over."),
            "gruppe");
        SaveContentType(ct);
        return ct;
    }

    private IContentType CreateArtikkelSitatElement()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "artikkelSitat",
            Name = "Artikkel Sitat",
            Description = "Uthevet sitat med valgfri kilde",
            Icon = "icon-quote",
            IsElement = true,
        };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("sitat", "Sitat", _textAreaDt, mandatory: true), "innhold");
        ct.AddPropertyType(Prop("kilde", "Kilde", _textStringDt), "innhold");
        SaveContentType(ct);
        return ct;
    }

    private IContentType CreateArtikkelCalloutElement()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "artikkelCallout",
            Name = "Artikkel Callout",
            Description = "Varselboks (info, obs, advarsel, suksess)",
            Icon = "icon-alert",
            IsElement = true,
        };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("tittel", "Tittel", _textStringDt), "innhold");
        ct.AddPropertyType(Prop("innhold", "Innhold", _richTextDt, mandatory: true), "innhold");
        ct.AddPropertyType(Prop("variant", "Variant", _calloutVariantDt, description: "Velg type varselboks"), "innhold");
        SaveContentType(ct);
        return ct;
    }

    /// <summary>
    /// Author byline. Person name + role + organization + date.
    /// Date defaults to article publishedAt if empty (handled in frontend).
    /// </summary>
    private IContentType CreateArtikkelBylineElement()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "artikkelByline",
            Name = "Forfatter (byline)",
            Description = "Personlig forfatter-byline. Vis navn, stilling, virksomhet og dato. Skjules hvis alle felt er tomme.",
            Icon = "icon-user",
            IsElement = true,
        };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("navn", "Navn", _textStringDt, description: "Forfatterens navn, eller 'Av redaksjonen'"), "innhold");
        ct.AddPropertyType(Prop("stilling", "Stilling", _textStringDt, description: "F.eks. 'Rådgiver'"), "innhold");
        ct.AddPropertyType(Prop("virksomhet", "Virksomhet", _textStringDt, description: "F.eks. 'Digitaliseringsdirektoratet'"), "innhold");
        ct.AddPropertyType(Prop("dato", "Dato", _datePickerDt, description: "Dato for artikkelen. Hvis tom brukes artikkelens publiseringsdato."), "innhold");
        SaveContentType(ct);
        return ct;
    }

    /// <summary>
    /// "Innhold fra [organisasjon]" footer block. Used when content was contributed by
    /// another organization rather than authored by a person. Typically placed at the bottom.
    /// </summary>
    private IContentType CreateArtikkelInnholdFraElement()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "artikkelInnholdFra",
            Name = "Innhold fra organisasjon",
            Description = "Markerer at innholdet kommer fra en annen virksomhet (ikke en navngitt forfatter).",
            Icon = "icon-shield",
            IsElement = true,
        };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("virksomhet", "Virksomhet", _textStringDt, mandatory: true, description: "Navn på virksomheten som har levert innholdet"), "innhold");
        ct.AddPropertyType(Prop("dato", "Sist oppdatert", _datePickerDt, description: "Dato for siste oppdatering. Hvis tom brukes artikkelens oppdateringsdato."), "innhold");
        SaveContentType(ct);
        return ct;
    }

    /// <summary>
    /// Contact card with background color. Designed for cases and about-us pages,
    /// but available on all content types per the same-everywhere principle.
    /// </summary>
    private IContentType CreateArtikkelKontaktkortElement()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "artikkelKontaktkort",
            Name = "Kontaktkort",
            Description = "Kontaktkort med navn, stilling, virksomhet, e-post og telefon. Lyseblå bakgrunn.",
            Icon = "icon-message",
            IsElement = true,
        };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("tittel", "Tittel", _textStringDt, description: "Valgfri overskrift, f.eks. 'Kontaktperson' eller 'Spørsmål?'"), "innhold");
        ct.AddPropertyType(Prop("navn", "Navn", _textStringDt, mandatory: true, description: "Kontaktpersonens navn"), "innhold");
        ct.AddPropertyType(Prop("stilling", "Stilling", _textStringDt), "innhold");
        ct.AddPropertyType(Prop("virksomhet", "Virksomhet", _textStringDt, description: "Anbefalt sammen med eller i stedet for e-post for å gjøre personen lett å finne"), "innhold");
        ct.AddPropertyType(Prop("epost", "E-post", _textStringDt, mandatory: true, description: "Kontaktens e-postadresse"), "innhold");
        ct.AddPropertyType(Prop("telefon", "Telefon", _textStringDt, description: "Valgfritt telefonnummer"), "innhold");
        SaveContentType(ct);
        return ct;
    }

    /// <summary>
    /// Single step within a Prosessteg container. Auto-numbered by position in frontend.
    /// </summary>
    private IContentType CreateArtikkelProsessStegItemElement()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "artikkelProsessStegItem",
            Name = "Prosesstegg-element",
            Description = "Et enkelt steg i en prosess. Nummereres automatisk fra rekkefølge.",
            Icon = "icon-list",
            IsElement = true,
        };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("tittel", "Etikett", _textStringDt, description: "Valgfri etikett ved siden av nummeret. Standard: 'Steg'. Kan overstyres til f.eks. 'Fase' eller 'Idé'."), "innhold");
        ct.AddPropertyType(Prop("beskrivelse", "Beskrivelse", _richTextDtRestricted, mandatory: true, description: "Beskrivelse av dette steget. Bare grunnleggende formatering tillatt."), "innhold");
        SaveContentType(ct);
        return ct;
    }

    /// <summary>
    /// Container for a numbered list of process steps. Allows ≥1 nested ProsessStegItem.
    /// </summary>
    private IContentType CreateArtikkelProsessStegElement()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "artikkelProsessteg",
            Name = "Prosessteg",
            Description = "Nummerert liste over steg i en prosess. Hvert steg får automatisk nummer.",
            Icon = "icon-ordered-list",
            IsElement = true,
        };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("tittel", "Tittel", _textStringDt, description: "Valgfri overskrift over hele prosessen, f.eks. 'Slik foregår prosessen'"), "innhold");
        ct.AddPropertyType(Prop("steg", "Steg", _blockListProsessStegItemsDt, mandatory: true, description: "Legg til ett eller flere steg. Nummereres automatisk."), "innhold");
        SaveContentType(ct);
        return ct;
    }

    /// <summary>
    /// Unified highlight block. Toggles control whether it shows as a colored fact box,
    /// a quote with « », or includes an image. Replaces artikkelInfoBoks, artikkelCallout,
    /// and artikkelSitat.
    /// </summary>
    private IContentType CreateArtikkelFremhevingElement()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "artikkelFremheving",
            Name = "Fremheving",
            Description = "Uthevet boks med valgfritt bilde, bakgrunnsfarge og sitat-tegn. Brukes for fakta, høydepunkter og sitater.",
            Icon = "icon-favorite",
            IsElement = true,
        };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("tittel", "Tittel", _textStringDt, description: "Valgfri overskrift over teksten"), "innhold");
        ct.AddPropertyType(Prop("tekst", "Tekst", _richTextDtRestricted, mandatory: true, description: "Hovedteksten i fremhevingen. Bare grunnleggende formatering tillatt (fet, kursiv, lister, lenker)."), "innhold");
        ct.AddPropertyType(Prop("bilde", "Bilde", _mediaPickerDt, description: "Valgfritt bilde til venstre for teksten på desktop, over på mobil"), "innhold");
        ct.AddPropertyType(Prop("bildeAlt", "Alternativ tekst for bilde", _textStringDt, description: "Beskriver bildet for skjermlesere. La stå tom hvis bildet kun er dekorativt."), "innhold");
        ct.AddPropertyType(Prop("visBakgrunn", "Vis bakgrunnsfarge", _trueFalseDt, description: "Slå på lyseblå bakgrunn (Faktaboks-stil). Standard på."), "innhold");
        ct.AddPropertyType(Prop("visAnforselstegn", "Vis anførselstegn", _trueFalseDt, description: "Slå på «...» rundt teksten (Sitat-stil). Standard av."), "innhold");
        ct.AddPropertyType(Prop("kilde", "Kilde", _textStringDt, description: "Valgfri kilde/citat-attribusjon, vises under teksten"), "innhold");
        SaveContentType(ct);
        return ct;
    }

    private IContentType CreateArtikkelBildeSeksjonElement()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "artikkelBildeSeksjon",
            Name = "Bilde",
            Description = "Bilde med valgfri bildetekst og fotokreditering",
            Icon = "icon-picture",
            IsElement = true,
        };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("bilde", "Bilde", _mediaPickerDt, mandatory: true), "innhold");
        ct.AddPropertyType(Prop("bildeAlt", "Alternativ tekst", _textStringDt, description: "Beskriver bildet for skjermlesere. La stå tom hvis bildet kun er dekorativt."), "innhold");
        ct.AddPropertyType(Prop("bildetekst", "Bildetekst", _textStringDt, description: "Bildetekst og evt. fotograf/kilde, f.eks. 'Foto: Dag Alveng'"), "innhold");
        SaveContentType(ct);
        return ct;
    }

    private void MigrateArtikkelBildeSeksjon()
    {
        var ct = _contentTypeService.Get("artikkelBildeSeksjon");
        if (ct == null) return;

        bool changed = false;

        // Rename to "Bilde" and update description
        if (ct.Name != "Bilde")
        {
            ct.Name = "Bilde";
            ct.Description = "Bilde med valgfri bildetekst og fotokreditering";
            changed = true;
        }

        // Add bildeAlt if missing
        if (!ct.PropertyTypes.Any(p => p.Alias == "bildeAlt"))
        {
            ct.AddPropertyType(Prop("bildeAlt", "Alternativ tekst", _textStringDt, description: "Beskriver bildet for skjermlesere. La stå tom hvis bildet kun er dekorativt."), "innhold");
            changed = true;
        }

        // Make bilde mandatory
        var bildeProp = ct.PropertyTypes.FirstOrDefault(p => p.Alias == "bilde");
        if (bildeProp != null && !bildeProp.Mandatory)
        {
            bildeProp.Mandatory = true;
            changed = true;
        }

        if (changed)
            SaveContentType(ct);
    }

    // --- Veiledning element types ---

    private IContentType CreateVeiledningTekstElement()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "veiledningTekst",
            Name = "Brødtekst (veiledning)",
            Description = "Rik tekstblokk med overskrifter (H2/H3/H4), lister, lenker, fet, kursiv og blockquote.",
            Icon = "icon-edit",
            IsElement = true,
        };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("innhold", "Innhold", _richTextDt, mandatory: true), "innhold");
        SaveContentType(ct);
        return ct;
    }

    private IContentType CreateVeiledningInfoElement()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "veiledningInfo",
            Name = "Infomodul",
            Description = "Informasjonsboks med tittel og innhold. Kan ha innebygd trekkspill og 'Les mer'-lenke.",
            Icon = "icon-info",
            IsElement = true,
        };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("tittel", "Tittel", _textStringDt, mandatory: true, sortOrder: 1), "innhold");
        ct.AddPropertyType(Prop("innhold", "Innhold", _richTextDt, mandatory: true, sortOrder: 2), "innhold");
        ct.AddPropertyType(Prop("trekkspill", "Trekkspill", _blockListAccordionDt, description: "Valgfri innebygd accordion under innholdet.", sortOrder: 3), "innhold");
        ct.AddPropertyType(Prop("lesMerTittel", "Les mer-tittel", _textStringDt, description: "Vises som lenketekst nederst, f.eks. 'Les mer hos Datatilsynet'.", sortOrder: 4), "innhold");
        ct.AddPropertyType(Prop("lesMerUrl", "Les mer-URL", _textStringDt, description: "URL som 'Les mer'-lenken peker til.", sortOrder: 5), "innhold");
        SaveContentType(ct);
        return ct;
    }

    private void MigrateVeiledningInfo()
    {
        var ct = _contentTypeService.Get("veiledningInfo");
        if (ct == null) return;

        bool changed = false;

        if (!ct.PropertyTypes.Any(p => p.Alias == "trekkspill"))
        {
            ct.AddPropertyType(Prop("trekkspill", "Trekkspill", _blockListAccordionDt, description: "Valgfri innebygd accordion under innholdet.", sortOrder: 3), "innhold");
            changed = true;
        }
        if (!ct.PropertyTypes.Any(p => p.Alias == "lesMerTittel"))
        {
            ct.AddPropertyType(Prop("lesMerTittel", "Les mer-tittel", _textStringDt, description: "Vises som lenketekst nederst, f.eks. 'Les mer hos Datatilsynet'.", sortOrder: 4), "innhold");
            changed = true;
        }
        if (!ct.PropertyTypes.Any(p => p.Alias == "lesMerUrl"))
        {
            ct.AddPropertyType(Prop("lesMerUrl", "Les mer-URL", _textStringDt, description: "URL som 'Les mer'-lenken peker til.", sortOrder: 5), "innhold");
            changed = true;
        }

        if (changed)
        {
            SaveContentType(ct);
            Console.WriteLine("ContentTypeComposer: Migrated veiledningInfo with trekkspill + lesMer fields");
        }
    }

    private IContentType CreateVeiledningEksempelElement()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "veiledningEksempel",
            Name = "Eksempel (veiledning)",
            Description = "Eksempel-boks med tittel og innhold. Brukes for å vise konkrete eksempler i et veiledningssteg.",
            Icon = "icon-lightbulb",
            IsElement = true,
        };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("tittel", "Tittel", _textStringDt, mandatory: true), "innhold");
        ct.AddPropertyType(Prop("innhold", "Innhold", _richTextDt, mandatory: true), "innhold");
        SaveContentType(ct);
        return ct;
    }

    private IContentType CreateVeiledningObsElement()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "veiledningObs",
            Name = "Obs",
            Description = "Varselboks med tittel og tekst. Brukes for å fremheve viktig informasjon i et veiledningssteg.",
            Icon = "icon-pushpin",
            IsElement = true,
        };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("tittel", "Tittel", _textStringDt, description: "Valgfri. Tom tittel vises som \"Obs\" på siden."), "innhold");
        ct.AddPropertyType(Prop("tekst", "Tekst", _richTextDt, mandatory: true), "innhold");
        SaveContentType(ct);
        return ct;
    }

    private void MigrateVeiledningObsRemoveVariant()
    {
        var ct = _contentTypeService.Get("veiledningObs");
        if (ct == null) return;

        bool changed = false;

        if (ct.PropertyTypes.Any(p => p.Alias == "variant"))
        {
            ct.RemovePropertyType("variant");
            changed = true;
            Console.WriteLine("ContentTypeComposer: Removed variant property from veiledningObs");
        }

        // Tittel is optional (Dorte): an empty tittel is shown as "Obs" in the frontend. Relax existing nodes.
        var tittel = ct.PropertyTypes.FirstOrDefault(p => p.Alias == "tittel");
        if (tittel != null && tittel.Mandatory)
        {
            tittel.Mandatory = false;
            changed = true;
        }

        // Backoffice icon: swap the warning triangle for "take note" (Dorte).
        // The published page uses HandKnot; here existing nodes in prod/tt02 are updated.
        if (ct.Icon != "icon-pushpin")
        {
            ct.Icon = "icon-pushpin";
            changed = true;
        }

        if (changed)
            SaveContentType(ct);
    }

    private IContentType CreateVeiledningTrekkspillElement()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "veiledningTrekkspill",
            Name = "Trekkspill (veiledning)",
            Description = "Klikkbar tittel som åpner skjult innhold under. Bra for bonus-info eller detaljer leseren kan hoppe over.",
            Icon = "icon-list",
            IsElement = true,
        };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("tittel", "Tittel", _textStringDt, mandatory: true), "innhold");
        ct.AddPropertyType(Prop("innhold", "Innhold", _richTextDt, mandatory: true), "innhold");
        SaveContentType(ct);
        return ct;
    }

    private IContentType CreateEksempelFeaturedElement()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "eksempelFeatured",
            Name = "Fremhevet eksempel",
            Description = "Stor hero-blokk på Eksempler-siden. Pek på ett eksempel som vises som featured.",
            Icon = "icon-bullhorn",
            IsElement = true,
        };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("eksempel", "Eksempel", _contentPickerDt, mandatory: true, description: "Velg eksempelet som skal fremheves.", sortOrder: 1), "innhold");
        ct.AddPropertyType(Prop("ingress", "Ingress (overstyr)", _textAreaDt, description: "Standard: eksemplets egen ingress. Skriv her for å overstyre.", sortOrder: 2), "innhold");
        SaveContentType(ct);
        return ct;
    }

    private IContentType CreateEksempelGruppeElement()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "eksempelGruppe",
            Name = "Eksempel-gruppe",
            Description = "Grid av eksempler. Velg tittel (valgfri), antall kolonner (1-4) og opptil 6 eksempler.",
            Icon = "icon-grid",
            IsElement = true,
        };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("tittel", "Tittel", _textStringDt, description: "Valgfri overskrift over gruppen.", sortOrder: 1), "innhold");
        ct.AddPropertyType(Prop("antallKolonner", "Antall kolonner", _kolonneDropdownDt, mandatory: true, description: "Hvor mange kort per rad i grid-visningen.", sortOrder: 2), "innhold");
        for (int i = 1; i <= 6; i++)
        {
            ct.AddPropertyType(Prop($"eksempel{i}", $"Eksempel {i}", _contentPickerDt, description: i == 1 ? "Velg eksempel som vises i kortet." : "Valgfri, la stå tom hvis gruppen skal ha færre kort.", sortOrder: 2 + i), "innhold");
        }
        ct.AddPropertyType(Prop("kortTag", "Merkelapp på kortene", _textStringDt, description: "Tekst på merkelappen øverst på hvert kort i gruppen. Standard: Eksempel", sortOrder: 9), "innhold");
        SaveContentType(ct);
        return ct;
    }

    private IContentType CreateEksempelRelatertElement()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "eksempelRelatert",
            Name = "Relatert innhold",
            Description = "3 kort som peker til relaterte artikler eller veiledninger.",
            Icon = "icon-link",
            IsElement = true,
        };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("tittel", "Tittel", _textStringDt, description: "Valgfri overskrift over de relaterte lenkene.", sortOrder: 1), "innhold");
        ct.AddPropertyType(Prop("relatert1", "Relatert 1", _contentPickerDt, description: "Velg artikkel eller veiledning.", sortOrder: 2), "innhold");
        ct.AddPropertyType(Prop("relatertTag1", "Merkelapp 1", _textStringDt, description: "Valgfri merkelapp på kort 1.", sortOrder: 3), "innhold");
        ct.AddPropertyType(Prop("relatert2", "Relatert 2", _contentPickerDt, description: "Valgfri.", sortOrder: 4), "innhold");
        ct.AddPropertyType(Prop("relatertTag2", "Merkelapp 2", _textStringDt, description: "Valgfri merkelapp på kort 2.", sortOrder: 5), "innhold");
        ct.AddPropertyType(Prop("relatert3", "Relatert 3", _contentPickerDt, description: "Valgfri.", sortOrder: 6), "innhold");
        ct.AddPropertyType(Prop("relatertTag3", "Merkelapp 3", _textStringDt, description: "Valgfri merkelapp på kort 3.", sortOrder: 7), "innhold");
        SaveContentType(ct);
        return ct;
    }

    private IContentType CreateEksempelKontaktElement()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "eksempelKontakt",
            Name = "Kontakt-boks",
            Description = "Kontakt-boks med tittel, navn, e-post og stilling.",
            Icon = "icon-mailbox",
            IsElement = true,
        };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("tittel", "Tittel", _textStringDt, mandatory: true, description: "Eks: 'Ønsker du å dele et eksempel?'", sortOrder: 1), "innhold");
        ct.AddPropertyType(Prop("navn", "Navn", _textStringDt, description: "Kontaktpersonens navn.", sortOrder: 2), "innhold");
        ct.AddPropertyType(Prop("epost", "E-post", _textStringDt, description: "Kontaktpersonens e-postadresse.", sortOrder: 3), "innhold");
        ct.AddPropertyType(Prop("stilling", "Stilling", _textStringDt, description: "Kontaktpersonens stilling/tittel.", sortOrder: 4), "innhold");
        SaveContentType(ct);
        return ct;
    }

    // --- Artikler Oversikt element types (mirror the eksempel modules, but for artikler) ---

    private IContentType CreateArtikkelFeaturedElement()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "artikkelFeatured",
            Name = "Fremhevet artikkel",
            Description = "Stor hero-blokk på Aktuelt-siden. Pek på én artikkel som vises som featured.",
            Icon = "icon-bullhorn",
            IsElement = true,
        };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("artikkel", "Artikkel", _contentPickerDt, mandatory: true, description: "Velg artikkelen som skal fremheves.", sortOrder: 1), "innhold");
        ct.AddPropertyType(Prop("ingress", "Ingress (overstyr)", _textAreaDt, description: "Standard: artikkelens egen ingress. Skriv her for å overstyre.", sortOrder: 2), "innhold");
        SaveContentType(ct);
        return ct;
    }

    private IContentType CreateArtikkelGruppeElement()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "artikkelGruppe",
            Name = "Artikkel-gruppe",
            Description = "Grid av artikler. Velg tittel (valgfri), antall kolonner (1-4) og opptil 6 artikler.",
            Icon = "icon-grid",
            IsElement = true,
        };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("tittel", "Tittel", _textStringDt, description: "Valgfri overskrift over gruppen.", sortOrder: 1), "innhold");
        ct.AddPropertyType(Prop("antallKolonner", "Antall kolonner", _kolonneDropdownDt, mandatory: true, description: "Hvor mange kort per rad i grid-visningen.", sortOrder: 2), "innhold");
        for (int i = 1; i <= 6; i++)
        {
            ct.AddPropertyType(Prop($"artikkel{i}", $"Artikkel {i}", _contentPickerDt, description: i == 1 ? "Velg artikkel som vises i kortet." : "Valgfri, la stå tom hvis gruppen skal ha færre kort.", sortOrder: 2 + i), "innhold");
        }
        SaveContentType(ct);
        return ct;
    }

    private IContentType CreateArtikkelRelatertElement()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "artikkelRelatert",
            Name = "Kort-gruppe (kun merkelapp)",
            Description = "3 kort med kun merkelapp og tittel (ingen bilde). Pek på artikler eller veiledninger.",
            Icon = "icon-link",
            IsElement = true,
        };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("tittel", "Tittel", _textStringDt, description: "Valgfri overskrift over kortene.", sortOrder: 1), "innhold");
        ct.AddPropertyType(Prop("relatert1", "Relatert 1", _contentPickerDt, description: "Velg artikkel eller veiledning.", sortOrder: 2), "innhold");
        ct.AddPropertyType(Prop("relatertTag1", "Merkelapp 1", _textStringDt, description: "Valgfri merkelapp på kort 1.", sortOrder: 3), "innhold");
        ct.AddPropertyType(Prop("relatert2", "Relatert 2", _contentPickerDt, description: "Valgfri.", sortOrder: 4), "innhold");
        ct.AddPropertyType(Prop("relatertTag2", "Merkelapp 2", _textStringDt, description: "Valgfri merkelapp på kort 2.", sortOrder: 5), "innhold");
        ct.AddPropertyType(Prop("relatert3", "Relatert 3", _contentPickerDt, description: "Valgfri.", sortOrder: 6), "innhold");
        ct.AddPropertyType(Prop("relatertTag3", "Merkelapp 3", _textStringDt, description: "Valgfri merkelapp på kort 3.", sortOrder: 7), "innhold");
        SaveContentType(ct);
        return ct;
    }

    // Suffixes the veiledning element types' display names so they do not collide
    // with artikkel elements in the Document Types list.
    private void MigrateVeiledningElementNames()
    {
        var renames = new[]
        {
            ("veiledningTekst", "Brødtekst (veiledning)"),
            ("veiledningTrekkspill", "Trekkspill (veiledning)"),
            ("veiledningEksempel", "Eksempel (veiledning)"),
        };

        foreach (var (alias, nyttNavn) in renames)
        {
            var ct = _contentTypeService.Get(alias);
            if (ct == null) continue;
            if (ct.Name == nyttNavn) continue;
            ct.Name = nyttNavn;
            SaveContentType(ct);
        }
    }

    // --- Block List DataTypes ---

    private void CreateBlockListDataTypes()
    {
        _blockListAccordionDt = CreateOrGetBlockListDataType(
            "Block List - Accordion Sections", "accordionSection");
        _blockListTipsDt = CreateOrGetBlockListDataType(
            "Block List - Tips", "tipItem");
        _blockListArtikkelDt = CreateOrGetMultiBlockListDataType(
            "Block List - Artikkel Innhold",
            BaseArticleModules);
        // Case has its own block list so it can diverge from artikkel later (currently identical)
        _blockListEksempelDt = CreateOrGetMultiBlockListDataType(
            "Block List - Eksempel Innhold",
            EksempelModules);
        _blockListVeiledningKortDt = CreateOrGetBlockListDataType(
            "Block List - Veiledning Kort", "veiledningKort");
        _blockListVerktoyKortDt = CreateOrGetBlockListDataType(
            "Block List - Verktøy Kort", "verktoyKort");
        // Used by artikkelProsessteg (container) to nest artikkelProsessStegItem children
        _blockListProsessStegItemsDt = CreateOrGetBlockListDataType(
            "Block List - Prosessteg Items", "artikkelProsessStegItem");
        // Block list for Om Oss seksjoner (replaces standalone omOssSeksjon child content)
        _blockListOmOssDt = CreateOrGetBlockListDataType(
            "Block List - Om Oss Seksjoner", "omOssBlokk");
        _blockListVeiledningStegDt = CreateOrGetMultiBlockListDataType(
            "Block List - Veiledning Steg",
            VeiledningStegModules);
        _blockListEksemplerSeksjonerDt = CreateOrGetMultiBlockListDataType(
            "Block List - Eksempler Seksjoner",
            new[] { "eksempelFeatured", "eksempelGruppe", "eksempelRelatert", "eksempelKontakt" });
        _blockListArtiklerSeksjonerDt = CreateOrGetMultiBlockListDataType(
            "Block List - Artikler Seksjoner",
            new[] { "artikkelFeatured", "artikkelGruppe", "artikkelRelatert" });
        _blockListVeiledningGuideDt = CreateOrGetMultiBlockListDataType(
            "Block List - Veiledning Guide",
            VeiledningGuideModules);
        _blockListForsideDt = CreateOrGetMultiBlockListDataType(
            "Block List - Forside Seksjoner",
            ForsideModules);
    }

    private IDataType CreateOrGetBlockListDataType(string name, string elementTypeAlias)
    {
        // Check if it already exists by name
        var existing = DataTypesByEditor(Constants.PropertyEditors.Aliases.BlockList)
            .FirstOrDefault(dt => dt.Name == name);
        if (existing != null)
        {
            if (string.IsNullOrEmpty(existing.EditorUiAlias))
            {
                existing.EditorUiAlias = "Umb.PropertyEditorUi.BlockList";
                SaveDataType(existing);
            }
            return existing;
        }

        var elementType = _contentTypeService.Get(elementTypeAlias)
            ?? throw new InvalidOperationException($"Element type '{elementTypeAlias}' not found");

        var blockListEditor = _propertyEditors[Constants.PropertyEditors.Aliases.BlockList]
            ?? throw new InvalidOperationException("Block List property editor not found");

        var dt = new DataType(blockListEditor, _configSerializer)
        {
            Name = name,
            DatabaseType = ValueStorageType.Ntext,
            EditorUiAlias = "Umb.PropertyEditorUi.BlockList",
            ConfigurationData = new Dictionary<string, object>
            {
                ["blocks"] = new object[]
                {
                    new { contentElementTypeKey = elementType.Key }
                }
            },
        };
        SaveDataType(dt);
        return dt;
    }

    /// <summary>
    /// Updates an existing Block List data type's allowed element types to match the given list.
    /// Use this to add/remove modules after initial creation. Idempotent.
    /// </summary>
    /// <summary>
    /// Per-content-element-type settings element mapping. Keys are content element
    /// type aliases; values are settings element type aliases. When a content type
    /// is added to a Block List, if its alias is in this map the block gets a
    /// settingsElementTypeKey too — adding the "Innstillinger" tab in the editor.
    /// </summary>
    private static readonly Dictionary<string, string> BlockSettingsByContent = new()
    {
        ["artikkelTrekkspill"] = "artikkelTrekkspillSettings",
    };

    /// <summary>
    /// Per-block label shown in the Block List overview, so the editor sees an excerpt of each
    /// module without opening it (Dorte's request, Drupal style). Uses Umbraco Flavored Markdown:
    /// {umbValue: alias | filter}. Aliases without an entry here get the default label (module name).
    /// </summary>
    private static readonly Dictionary<string, string> BlockLabelByContent = new()
    {
        ["artikkelTekst"]        = "{umbValue: innhold | stripHtml | wordLimit:12}",
        ["artikkelInfoBoks"]     = "{umbValue: innhold | stripHtml | wordLimit:12}",
        ["artikkelBildeSeksjon"] = "{umbValue: bildetekst | fallback:Bilde}",
        ["artikkelFremheving"]   = "{umbValue: tekst | stripHtml | wordLimit:12}",
        ["artikkelKontaktkort"]  = "{umbValue: navn | fallback:Kontaktkort}",
        ["veiledningTekst"]      = "{umbValue: innhold | stripHtml | wordLimit:12}",
        ["veiledningInfo"]       = "{umbValue: tittel | fallback:Info}",
        ["veiledningEksempel"]   = "{umbValue: tittel | fallback:Eksempel}",
        ["veiledningObs"]        = "{umbValue: tittel | fallback:Obs}",
        ["veiledningTrekkspill"] = "{umbValue: tittel | fallback:Trekkspill}",
    };

    private object? BuildBlockConfig(string alias, string contextName, string operation)
    {
        var elementType = _contentTypeService.Get(alias);
        if (elementType == null)
        {
            Console.WriteLine($"ContentTypeComposer: Element type '{alias}' not found, skipping in block list '{contextName}' ({operation})");
            return null;
        }
        var block = new Dictionary<string, object>
        {
            ["contentElementTypeKey"] = elementType.Key,
        };
        if (BlockSettingsByContent.TryGetValue(alias, out var settingsAlias))
        {
            var settingsType = _contentTypeService.Get(settingsAlias);
            if (settingsType != null)
            {
                block["settingsElementTypeKey"] = settingsType.Key;
            }
            else
            {
                Console.WriteLine($"ContentTypeComposer: Settings element type '{settingsAlias}' for '{alias}' not found in block list '{contextName}' — skipping settings");
            }
        }
        if (BlockLabelByContent.TryGetValue(alias, out var label))
        {
            block["label"] = label;
        }
        return block;
    }

    private void RefreshMultiBlockListAllowedModules(string name, string[] elementTypeAliases)
    {
        var dt = DataTypesByEditor(Constants.PropertyEditors.Aliases.BlockList)
            .FirstOrDefault(d => d.Name == name);
        if (dt == null) return;

        var blocks = elementTypeAliases
            .Select(alias => BuildBlockConfig(alias, name, "refresh"))
            .Where(b => b != null)
            .ToArray();

        var config = dt.ConfigurationData ?? new Dictionary<string, object>();
        config["blocks"] = blocks;
        dt.ConfigurationData = config;
        SaveDataType(dt);
    }

    private IDataType CreateOrGetMultiBlockListDataType(string name, string[] elementTypeAliases)
    {
        // Check if it already exists by name
        var existing = DataTypesByEditor(Constants.PropertyEditors.Aliases.BlockList)
            .FirstOrDefault(dt => dt.Name == name);
        if (existing != null)
        {
            if (string.IsNullOrEmpty(existing.EditorUiAlias))
            {
                existing.EditorUiAlias = "Umb.PropertyEditorUi.BlockList";
                SaveDataType(existing);
            }
            return existing;
        }

        // Skip missing element types so the block list can be created during incremental
        // development. Missing types are logged so they can be tracked down.
        var blocks = elementTypeAliases
            .Select(alias => BuildBlockConfig(alias, name, "create"))
            .Where(b => b != null)
            .ToArray();

        var blockListEditor = _propertyEditors[Constants.PropertyEditors.Aliases.BlockList]
            ?? throw new InvalidOperationException("Block List property editor not found");

        var dt = new DataType(blockListEditor, _configSerializer)
        {
            Name = name,
            DatabaseType = ValueStorageType.Ntext,
            EditorUiAlias = "Umb.PropertyEditorUi.BlockList",
            ConfigurationData = new Dictionary<string, object>
            {
                ["blocks"] = blocks
            },
        };
        SaveDataType(dt);
        return dt;
    }

    // ── Module lists ───────────────────────────────────────────────────
    // Single source of truth for which element types are allowed in each
    // content type's body Block List. To add a new module everywhere:
    // add it to BaseArticleModules. To diverge case from artikkel later:
    // build EksempelModules as BaseArticleModules.Concat(...).ToArray().

    private static readonly string[] BaseArticleModules =
    {
        "artikkelTekst",
        "artikkelBildeSeksjon",
        "artikkelTrekkspill",
        // New unified module replacing InfoBoks + Callout + Sitat
        "artikkelFremheving",
        // Process steps (container + nested items)
        "artikkelProsessteg",
        // Author/contact variants
        "artikkelByline",
        "artikkelInnholdFra",
        "artikkelKontaktkort",
        // Legacy (still in DB, will be removed once no content references them):
        // "artikkelHero", "artikkelInfoBoks", "artikkelCallout", "artikkelSitat"
    };

    private static readonly string[] EksempelModules = BaseArticleModules;

    private static readonly string[] VeiledningStegModules =
    {
        "veiledningTekst",
        "veiledningInfo",
        "veiledningEksempel",
        "veiledningObs",
        "veiledningTrekkspill",
    };

    private static readonly string[] VeiledningGuideModules =
    {
        "veiledningTekst",
        "veiledningTrekkspill",
        "veiledningObs",
    };

    // Forside modules in Figma order (default when the editor builds the page).
    private static readonly string[] ForsideModules =
    {
        "forsideHero",
        "forsideAktuelt",
        "forsideArrangementer",
        "forsideVeiledning",
        "forsideLaerAvAndre",
        "forsideForstaRegelverket",
        "forsideSandkasse",
    };

    // ── RichText configurations ────────────────────────────────────────
    // Single source of truth for ALL RichText editors in the CMS.
    // To change a toolbar or add/remove a Tiptap feature: edit the lists below.
    // To add a new RichText variant: add a new pair of constants and one EnsureRichTextDataType call.
    //
    // Removing an extension blocks the feature entirely (no paste, no drag-drop, no shortcut).
    // Removing a toolbar button only hides it in UI — the extension must also be removed to fully block.

    private const string StandardRichTextName = "Richtext editor";
    private const string RestrictedRichTextName = "Richtext editor (begrenset)";

    private static readonly List<List<List<string>>> StandardToolbar = new()
    {
        new()
        {
            // Paragraph (= "Normal" reset) before headings so editors can revert
            // a heading back to body text without retyping. Heading extension
            // already covers paragraph as one of its toggle states; the toolbar
            // button just makes it discoverable.
            //
            // ClearFormatting (eraser icon) sits next to it as the "wash" button
            // that strips inline marks (bold, italic, color, font-family, etc).
            // The pair gives editors two buttons:
            //   - Paragraph: change current block type back to body text
            //   - ClearFormatting: strip marks/inline-styles from selection
            // Click both to fully normalize a pasted-in mess.
            new() { "Umb.Tiptap.Toolbar.Paragraph", "Umb.Tiptap.Toolbar.Heading2", "Umb.Tiptap.Toolbar.Heading3", "Umb.Tiptap.Toolbar.Heading4", "Umb.Tiptap.Toolbar.ClearFormatting" },
            new() { "Umb.Tiptap.Toolbar.SourceEditor" },
            new() { "Umb.Tiptap.Toolbar.Bold", "Umb.Tiptap.Toolbar.Italic", "Umb.Tiptap.Toolbar.Underline" },
            new() { "Umb.Tiptap.Toolbar.TextAlignLeft", "Umb.Tiptap.Toolbar.TextAlignCenter", "Umb.Tiptap.Toolbar.TextAlignRight" },
            new() { "Umb.Tiptap.Toolbar.BulletList", "Umb.Tiptap.Toolbar.OrderedList" },
            new() { "Umb.Tiptap.Toolbar.Blockquote" },
            new() { "Umb.Tiptap.Toolbar.Link", "Umb.Tiptap.Toolbar.Unlink" },
        }
    };

    private static readonly List<string> StandardExtensions = new()
    {
        "Umb.Tiptap.RichTextEssentials",
        "Umb.Tiptap.Anchor",
        "Umb.Tiptap.Block",
        "Umb.Tiptap.Blockquote",
        "Umb.Tiptap.Bold",
        "Umb.Tiptap.BulletList",
        "Umb.Tiptap.CodeBlock",
        "Umb.Tiptap.Heading",
        "Umb.Tiptap.HtmlAttributeClass",
        "Umb.Tiptap.HtmlAttributeDataset",
        "Umb.Tiptap.HtmlAttributeId",
        "Umb.Tiptap.HtmlAttributeStyle",
        "Umb.Tiptap.HtmlTagDiv",
        "Umb.Tiptap.HtmlTagSpan",
        "Umb.Tiptap.Italic",
        "Umb.Tiptap.Link",
        "Umb.Tiptap.OrderedList",
        "Umb.Tiptap.Strike",
        "Umb.Tiptap.Subscript",
        "Umb.Tiptap.Superscript",
        "Umb.Tiptap.Table",
        "Umb.Tiptap.TextAlign",
        "Umb.Tiptap.TextDirection",
        "Umb.Tiptap.TextIndent",
        "Umb.Tiptap.TrailingNode",
        "Umb.Tiptap.Underline",
        // Excluded: Image, Embed, HorizontalRule, Figure, MediaUpload
    };

    // Restricted: for highlight blocks (Fremheving) and process step descriptions.
    // No headings (block is itself a highlight, no nested sections), no source editor,
    // no alignment, no blockquote (handled by visAnforselstegn toggle).
    // ClearFormatting ("fjern formatering") is included here too — ALL RichText
    // editors must have a wash button so editors can strip pasted-in marks/styles.
    private static readonly List<List<List<string>>> RestrictedToolbar = new()
    {
        new()
        {
            new() { "Umb.Tiptap.Toolbar.Bold", "Umb.Tiptap.Toolbar.Italic", "Umb.Tiptap.Toolbar.ClearFormatting" },
            new() { "Umb.Tiptap.Toolbar.BulletList", "Umb.Tiptap.Toolbar.OrderedList" },
            new() { "Umb.Tiptap.Toolbar.Link", "Umb.Tiptap.Toolbar.Unlink" },
        }
    };

    private static readonly List<string> RestrictedExtensions = new()
    {
        "Umb.Tiptap.RichTextEssentials",
        "Umb.Tiptap.Bold",
        "Umb.Tiptap.BulletList",
        "Umb.Tiptap.HtmlAttributeClass",
        "Umb.Tiptap.HtmlAttributeId",
        "Umb.Tiptap.Italic",
        "Umb.Tiptap.Link",
        "Umb.Tiptap.OrderedList",
        "Umb.Tiptap.TrailingNode",
    };

    /// <summary>
    /// Ensures all named RichText data types exist with correct toolbar+extensions config.
    /// Runs every startup and overwrites the config to match constants above.
    /// </summary>
    private void EnsureRichTextDataTypes()
    {
        EnsureRichTextDataType(StandardRichTextName, StandardToolbar, StandardExtensions);
        EnsureRichTextDataType(RestrictedRichTextName, RestrictedToolbar, RestrictedExtensions);
    }

    private IDataType EnsureRichTextDataType(string name, List<List<List<string>>> toolbar, List<string> extensions)
    {
        var existing = DataTypesByEditor(Constants.PropertyEditors.Aliases.RichText)
            .FirstOrDefault(dt => dt.Name == name);

        if (existing == null)
        {
            // Create new variant by cloning the editor reference from any existing RichText DT
            var template = DataTypesByEditor(Constants.PropertyEditors.Aliases.RichText).First();
            var editor = _propertyEditors[Constants.PropertyEditors.Aliases.RichText]
                ?? throw new InvalidOperationException("RichText editor not found");
            existing = new DataType(editor, _configSerializer)
            {
                Name = name,
                DatabaseType = ValueStorageType.Ntext,
                EditorUiAlias = template.EditorUiAlias,
                ConfigurationData = new Dictionary<string, object>(),
            };
            SaveDataType(existing);
            Console.WriteLine($"ContentTypeComposer: Created RichText data type '{name}'");
        }

        var config = existing.ConfigurationData ?? new Dictionary<string, object>();
        config["toolbar"] = toolbar;
        config["extensions"] = extensions;
        existing.ConfigurationData = config;
        SaveDataType(existing);
        return existing;
    }

    // --- Container helper ---

    private void CreateContainerIfMissing(string alias, string name, string icon, string childAlias)
    {
        if (_contentTypeService.Get(alias) != null) return;
        var childType = _contentTypeService.Get(childAlias);
        if (childType == null) return;
        CreateContainer(alias, name, icon, childType);
    }

    private void CreateContainer(string alias, string name, string icon, IContentType childType)
    {
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = alias,
            Name = name,
            Icon = icon,
            AllowedAsRoot = true,
        };
        ct.AllowedContentTypes = new[]
        {
            new ContentTypeSort(childType.Key, 0, childType.Alias)
        };
        SaveContentType(ct);
    }

    // --- Document types ---

    private IContentType CreateArtikkel()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "artikkel",
            Name = "Artikkel",
            Description = "Artikler og nyheter",
            Icon = "icon-newspaper-alt",
            AllowedAsRoot = false,
        };
        ct.AddPropertyGroup("innhold", "Innhold");
        AddArtikkelhodeFields(ct);
        ct.AddPropertyType(Prop("innhold", "Innhold", _blockListArtikkelDt, description: "Hovedinnhold", sortOrder: 5), "innhold");

        ct.AddPropertyGroup("seo", "SEO");
        ct.AddPropertyType(Prop("seoTittel", "SEO-tittel", _textStringDt, description: "Overstyr tittel i søkeresultater og sosiale medier"), "seo");
        ct.AddPropertyType(Prop("seoBeskrivelse", "SEO-beskrivelse", _textAreaDt, description: "Overstyr beskrivelse i søkeresultater og sosiale medier"), "seo");
        ct.AddPropertyType(Prop("seoBilde", "SEO-bilde", _mediaPickerDt, description: "Bilde som vises ved deling på sosiale medier"), "seo");
        SetStandardGroupSortOrders(ct);
        SaveContentType(ct);
        return ct;
    }

    private void MigrateRemoveLegacyCleanup()
    {
        var aliasesToRemove = new[]
        {
            "faqSamling",
            "faq",
            "ordbokSamling",
            "ordbokOppslag",
            "merkelapper",
            "merkelapp",
            "veiledningOversikt",
            "veiledningTaValg",
            "veiledningTaValgItem",
            "veiledningLenkekort",
        };

        foreach (var alias in aliasesToRemove)
        {
            var ct = _contentTypeService.Get(alias);
            if (ct == null) continue;
            try
            {
                _contentService.GetPagedOfType(ct.Id, 0, 1, out long nodeCount, filter: null!); // the interface says non-nullable, but ContentService treats null as no filter
                Console.WriteLine($"ContentTypeComposer: WARNING — permanently cascade-deleting content type '{alias}' and its {nodeCount} content node(s). This runs on every startup.");
                _contentTypeService.Delete(ct);
                Console.WriteLine($"ContentTypeComposer: Removed legacy '{alias}' content type and all its nodes");
            }
            catch (Exception ex)
            {
                Console.WriteLine($"ContentTypeComposer: Failed to remove '{alias}': {ex.Message}");
            }
        }
    }

    private void MigrateCaserToEksempler()
    {
        var existing = _contentTypeService.Get("eksempel");
        if (existing != null && existing.PropertyTypes.Any(p => p.Alias == "artikkelBilde"))
        {
            return;
        }

        foreach (var alias in new[] { "case", "caser", "eksempler", "eksempel" })
        {
            var ct = _contentTypeService.Get(alias);
            if (ct == null) continue;
            try
            {
                _contentService.GetPagedOfType(ct.Id, 0, 1, out long nodeCount, filter: null!); // the interface says non-nullable, but ContentService treats null as no filter
                Console.WriteLine($"ContentTypeComposer: WARNING — permanently cascade-deleting content type '{alias}' and its {nodeCount} content node(s) for Caser→Eksempler rename. This runs on every startup.");
                _contentTypeService.Delete(ct);
                Console.WriteLine($"ContentTypeComposer: Deleted legacy '{alias}' content type for Caser→Eksempler rename");
            }
            catch (Exception ex)
            {
                Console.WriteLine($"ContentTypeComposer: Failed to delete '{alias}': {ex.Message}");
            }
        }
    }

    private void MigrateSide()
    {
        var ct = _contentTypeService.Get("side");
        if (ct == null) return;

        bool changed = false;

        if (!ct.PropertyTypes.Any(p => p.Alias == "ingress"))
        {
            ct.AddPropertyType(Prop("ingress", "Ingress", _textAreaDt, mandatory: true, description: "Kort introduksjonstekst som vises under tittelen.", sortOrder: 2), "innhold");
            changed = true;
        }
        if (!ct.PropertyTypes.Any(p => p.Alias == "artikkelBilde"))
        {
            ct.AddPropertyType(Prop("artikkelBilde", "Hovedbilde", _mediaPickerDt, description: "Hovedbilde som vises ved siden av tittelen.", sortOrder: 3), "innhold");
            changed = true;
        }
        if (!ct.PropertyTypes.Any(p => p.Alias == "bildeAlt"))
        {
            ct.AddPropertyType(Prop("bildeAlt", "Alternativ tekst for bilde", _textStringDt, description: "Beskriver bildet for skjermlesere.", sortOrder: 4), "innhold");
            changed = true;
        }
        var innholdProp = ct.PropertyTypes.FirstOrDefault(p => p.Alias == "innhold");
        if (innholdProp != null && innholdProp.DataTypeId != _blockListArtikkelDt.Id)
        {
            innholdProp.DataTypeId = _blockListArtikkelDt.Id;
            changed = true;
        }

        if (ct.PropertyTypes.Any(p => p.Alias == "template"))
        {
            ct.RemovePropertyType("template");
            changed = true;
        }

        if (EnsureInnstillingerGroup(ct, "slug")) changed = true;
        if (SetPropertySortOrders(ct,
            ("tittel", 1), ("ingress", 2), ("artikkelBilde", 3), ("bildeAlt", 4), ("innhold", 5),
            ("slug", 1))) changed = true;
        if (SetStandardGroupSortOrders(ct)) changed = true;

        if (changed)
            SaveContentType(ct);
    }

    private void MigrateVeiledningGuideEditorLayout()
    {
        var ct = _contentTypeService.Get("veiledningGuide");
        if (ct == null) return;

        bool changed = false;

        if (EnsureInnstillingerGroup(ct, "slug")) changed = true;
        if (SetPropertySortOrders(ct,
            ("tittel", 1), ("ingress", 2), ("innholdBlokker", 3), ("stegGruppeTittler", 4),
            ("slug", 1))) changed = true;
        if (SetStandardGroupSortOrders(ct)) changed = true;

        if (changed)
            SaveContentType(ct);
    }

    private void MigrateVeiledningSteg()
    {
        var ct = _contentTypeService.Get("veiledningSteg");
        if (ct == null) return;

        bool changed = false;

        if (!ct.PropertyTypes.Any(p => p.Alias == "ingress"))
        {
            ct.AddPropertyType(Prop("ingress", "Ingress", _textAreaDt, description: "Valgfri. Stegsider bruker brødtekst-modul i stedet (Dorte).", sortOrder: 2), "innhold");
            changed = true;
        }

        // Ingress is no longer required on step pages (Dorte): content is to live in a
        // body text module so that all text gets the same size. Relax existing nodes.
        var ingressProp = ct.PropertyTypes.FirstOrDefault(p => p.Alias == "ingress");
        if (ingressProp != null && ingressProp.Mandatory)
        {
            ingressProp.Mandatory = false;
            changed = true;
        }

        if (!ct.PropertyTypes.Any(p => p.Alias == "innholdBlokker"))
        {
            ct.AddPropertyType(Prop("innholdBlokker", "Innhold", _blockListVeiledningStegDt, description: "Moduler som utgjør innholdet i steget (tekst, info, eksempel, obs, trekkspill).", sortOrder: 3), "innhold");
            changed = true;
        }

        foreach (var alias in new[] { "innhold", "infoKortTittel", "infoKortInnhold", "accordionSeksjoner", "eksempelTittel", "eksempelTekst" })
        {
            if (ct.PropertyTypes.Any(p => p.Alias == alias))
            {
                ct.RemovePropertyType(alias);
                changed = true;
            }
        }

        // guideSlug is set automatically from the guide (VeiledningStegGuideSlugHandler), so it is no longer
        // required. Relax existing nodes.
        var guideSlugProp = ct.PropertyTypes.FirstOrDefault(p => p.Alias == "guideSlug");
        if (guideSlugProp != null && guideSlugProp.Mandatory)
        {
            guideSlugProp.Mandatory = false;
            changed = true;
        }

        if (EnsureInnstillingerGroup(ct, "slug", "guideSlug", "steg", "understeg")) changed = true;
        if (SetPropertySortOrders(ct,
            ("tittel", 1), ("ingress", 2), ("innholdBlokker", 3),
            ("slug", 1), ("guideSlug", 2), ("steg", 3), ("understeg", 4))) changed = true;
        if (SetStandardGroupSortOrders(ct)) changed = true;

        if (changed)
            SaveContentType(ct);
    }

    private void MigrateVeiledningGuideInnhold()
    {
        var ct = _contentTypeService.Get("veiledningGuide");
        if (ct == null) return;

        bool changed = false;

        if (!ct.PropertyTypes.Any(p => p.Alias == "ingress"))
        {
            ct.AddPropertyType(Prop("ingress", "Ingress", _textAreaDt, mandatory: true, description: "Kort introduksjonstekst som vises under tittelen.", sortOrder: 2), "innhold");
            changed = true;
        }

        if (!ct.PropertyTypes.Any(p => p.Alias == "innholdBlokker"))
        {
            ct.AddPropertyType(Prop("innholdBlokker", "Innhold", _blockListVeiledningGuideDt, description: "Moduler som vises på guide-oversikten (tekst, trekkspill, obs).", sortOrder: 3), "innhold");
            changed = true;
        }

        if (ct.PropertyTypes.Any(p => p.Alias == "introTekst"))
        {
            ct.RemovePropertyType("introTekst");
            changed = true;
        }

        if (SetPropertySortOrders(ct,
            ("tittel", 1), ("ingress", 2), ("innholdBlokker", 3), ("stegGruppeTittler", 4))) changed = true;

        if (changed)
            SaveContentType(ct);
    }

    /// <summary>
    /// Adds the standard Artikkelhode field set (title, slug, ingress, image, alt, background)
    /// to a content type. Used by both artikkel and case so the editor experience is identical.
    /// </summary>
    private void AddArtikkelhodeFields(IContentType ct)
    {
        ct.AddPropertyType(Prop("tittel", "Tittel", _textStringDt, mandatory: true, sortOrder: 1), "innhold");
        ct.AddPropertyType(Prop("ingress", "Ingress", _textAreaDt, mandatory: true, description: "Kort introduksjonstekst som vises under tittelen.", sortOrder: 2), "innhold");
        ct.AddPropertyType(Prop("artikkelBilde", "Hovedbilde", _mediaPickerDt, description: "Hovedbilde som vises ved siden av tittelen (eller under på mobil).", sortOrder: 3), "innhold");
        ct.AddPropertyType(Prop("bildeAlt", "Alternativ tekst for bilde", _textStringDt, description: "Beskriver bildet for skjermlesere. La stå tom hvis bildet kun er dekorativt.", sortOrder: 4), "innhold");

        ct.AddPropertyGroup("innstillinger", "Innstillinger");
        // Not mandatory: an empty slug is auto-generated from tittel on save (ContentSlugHandler).
        ct.AddPropertyType(Prop("slug", "Slug", _textStringDt, description: "URL-vennlig identifikator. Genereres automatisk fra tittel hvis tom.", sortOrder: 1), "innstillinger");
        // Background color is NOT part of the shared header any more, color only on artikkel (see MigrateArtikkelType).
    }

    /// <summary>
    /// Farge (bakgrunn) may only be chosen on the rich article template (Lars + designers 2026-06-05):
    /// artikkel, eksempel, enkelVeiledning, sandkasse, omOss. The simple templates (side, stegartikkel) must
    /// not have a color. Other colors (cards, sections) are based on this choice in the frontend. Ensures the field
    /// on the rich types and removes it from the simple ones. Removal is destructive: drops hvit/lyseblaa values.
    /// </summary>
    private void EnforceBakgrunnScope()
    {
        const string bakgrunnDesc = "Bakgrunnsfarge for artikkelhodet.";
        foreach (var alias in new[] { "artikkel", "eksempel", "enkelVeiledning", "sandkasse", "omOss" })
        {
            var ct = _contentTypeService.Get(alias);
            if (ct == null) continue;
            var bakgrunn = ct.PropertyTypes.FirstOrDefault(p => p.Alias == "bakgrunn");
            if (bakgrunn != null)
            {
                // The field already exists: migrate to the color picker, make it mandatory (no empty
                // row) and update the description. AddPropertyType below does not run on existing
                // fields, so this has to be done explicitly.
                bool changed = false;
                if (bakgrunn.DataTypeKey != _bakgrunnDropdownDt.Key)
                {
                    bakgrunn.DataTypeId = _bakgrunnDropdownDt.Id;
                    bakgrunn.DataTypeKey = _bakgrunnDropdownDt.Key;
                    bakgrunn.PropertyEditorAlias = _bakgrunnDropdownDt.EditorAlias;
                    changed = true;
                }
                if (!bakgrunn.Mandatory) { bakgrunn.Mandatory = true; changed = true; }
                if (bakgrunn.Description != bakgrunnDesc) { bakgrunn.Description = bakgrunnDesc; changed = true; }
                if (changed)
                {
                    SaveContentType(ct);
                    Console.WriteLine($"ContentTypeComposer: Migrated bakgrunn to color picker on '{alias}'");
                }
                continue;
            }
            if (!ct.PropertyGroups.Any(g => g.Alias == "innstillinger"))
                ct.AddPropertyGroup("innstillinger", "Innstillinger");
            ct.AddPropertyType(Prop("bakgrunn", "Bakgrunn", _bakgrunnDropdownDt, mandatory: true, description: bakgrunnDesc, sortOrder: 2), "innstillinger");
            SaveContentType(ct);
            Console.WriteLine($"ContentTypeComposer: Ensured bakgrunn on '{alias}' (rich article template)");
        }
        // Clean away the old dropdown data type (replaced by the color picker) when no field
        // references it any more. The color picker has the same name but a different editor alias.
        foreach (var oldDropdown in DataTypesByEditor(Constants.PropertyEditors.Aliases.DropDownListFlexible)
                     .Where(dt => dt.Name == "Artikkelhode Bakgrunn").ToList())
        {
            DeleteDataType(oldDropdown);
            Console.WriteLine("ContentTypeComposer: Deleted old dropdown data type 'Artikkelhode Bakgrunn'");
        }
        foreach (var alias in new[] { "side", "stegartikkel" })
        {
            var ct = _contentTypeService.Get(alias);
            if (ct == null) continue;
            if (!ct.PropertyTypes.Any(p => p.Alias == "bakgrunn")) continue;
            ct.RemovePropertyType("bakgrunn");
            SaveContentType(ct);
            Console.WriteLine($"ContentTypeComposer: Removed bakgrunn from '{alias}' (color only on the rich article template)");
        }
    }

    /// <summary>
    /// The editor's switch for the table of contents ("På denne siden") on articles, guides and the pages
    /// under "Andre sider". Off by default, so existing pages look the same until an editor turns it on.
    /// Examples must not have one (design), so the field is removed there.
    /// </summary>
    private void EnsureInnholdsfortegnelse()
    {
        const string desc = "Viser «På denne siden» med oversikt og lenker til overskrift 2 (H2) rett etter ingressen. Lages automatisk og vises bare når artikkelen har minst to slike overskrifter.";
        var eksempel = _contentTypeService.Get("eksempel");
        if (eksempel != null && eksempel.PropertyTypes.Any(p => p.Alias == "visInnholdsfortegnelse"))
        {
            eksempel.RemovePropertyType("visInnholdsfortegnelse");
            SaveContentType(eksempel);
            Console.WriteLine("ContentTypeComposer: Removed visInnholdsfortegnelse from 'eksempel'");
        }
        foreach (var alias in new[] { "artikkel", "enkelVeiledning", "side", "omOss", "sandkasse" })
        {
            var ct = _contentTypeService.Get(alias);
            if (ct == null || ct.PropertyTypes.Any(p => p.Alias == "visInnholdsfortegnelse")) continue;
            if (!ct.PropertyGroups.Any(g => g.Alias == "innstillinger"))
                ct.AddPropertyGroup("innstillinger", "Innstillinger");
            var last = ct.PropertyGroups.First(g => g.Alias == "innstillinger").PropertyTypes?.Select(p => p.SortOrder).DefaultIfEmpty(0).Max() ?? 0;
            ct.AddPropertyType(Prop("visInnholdsfortegnelse", "Vis innholdsfortegnelse?", _trueFalseDt, description: desc, sortOrder: last + 1), "innstillinger");
            SaveContentType(ct);
            Console.WriteLine($"ContentTypeComposer: Ensured visInnholdsfortegnelse on '{alias}'");
        }
    }

    /// <summary>
    /// The editor's switch for pages written in nynorsk. The frontend sets lang="nn" on the page, and on
    /// cards that link to it, so screen readers and search engines read it as nynorsk.
    /// </summary>
    private void EnsureErNynorsk()
    {
        const string desc = "Slå på når teksten på siden er skrevet på nynorsk. Da blir siden og kortene som lenker til den merket som nynorsk, slik at skjermlesere og søkemotorer leser den riktig.";
        foreach (var alias in NynorskPageTypes)
        {
            var ct = _contentTypeService.Get(alias);
            if (ct == null || ct.PropertyTypes.Any(p => p.Alias == "erNynorsk")) continue;
            if (!ct.PropertyGroups.Any(g => g.Alias == "innstillinger"))
                ct.AddPropertyGroup("innstillinger", "Innstillinger");
            var last = ct.PropertyGroups.First(g => g.Alias == "innstillinger").PropertyTypes?.Select(p => p.SortOrder).DefaultIfEmpty(0).Max() ?? 0;
            ct.AddPropertyType(Prop("erNynorsk", "Siden er på nynorsk", _trueFalseDt, description: desc, sortOrder: last + 1), "innstillinger");
            SaveContentType(ct);
            Console.WriteLine($"ContentTypeComposer: Ensured erNynorsk on '{alias}'");
        }
    }

    private static readonly string[] NynorskPageTypes =
    {
        "forside", "artikkel", "eksempel", "enkelVeiledning", "veiledningGuide", "veiledningSteg",
        "stegartikkel", "kalenderhendelse", "side", "omOss", "sandkasse",
    };

    /// <summary>
    /// Slug can be left empty and is auto-generated from tittel on save (ContentSlugHandler), cf.
    /// the field description. Makes slug not mandatory on the rich templates and relaxes existing nodes.
    /// </summary>
    private void EnsureSlugOptional()
    {
        // veiledningGuide/veiledningSteg were missing here, so slug was mandatory there -> the editor
        // HAD to type it by hand and got it wrong (content disappeared). ContentSlugHandler auto-generates
        // from tittel when the field is empty, so non-mandatory + a clear description is enough.
        const string autoDesc = "URL-vennlig identifikator. La stå tom for å generere automatisk fra tittelen.";
        foreach (var alias in new[] { "artikkel", "eksempel", "enkelVeiledning", "sandkasse", "omOss", "side", "stegartikkel", "veiledningGuide", "veiledningSteg" })
        {
            var ct = _contentTypeService.Get(alias);
            if (ct == null) continue;
            var slug = ct.PropertyTypes.FirstOrDefault(p => p.Alias == "slug");
            if (slug == null) continue;
            bool changed = false;
            if (slug.Mandatory) { slug.Mandatory = false; changed = true; }
            // Set the help text only when it is empty or the old default (do not overwrite a customized one).
            if ((string.IsNullOrWhiteSpace(slug.Description) || slug.Description == "URL-vennlig identifikator.")
                && slug.Description != autoDesc)
            {
                slug.Description = autoDesc;
                changed = true;
            }
            if (changed)
            {
                SaveContentType(ct);
                Console.WriteLine($"ContentTypeComposer: slug not mandatory + help text on '{alias}'");
            }
        }
    }

    private static readonly Dictionary<string, int> StandardGroupSortOrders = new()
    {
        { "innhold", 1 },
        { "innstillinger", 50 },
        { "seo", 100 },
    };

    private bool SetStandardGroupSortOrders(IContentType ct)
    {
        bool changed = false;
        foreach (var grp in ct.PropertyGroups)
        {
            if (StandardGroupSortOrders.TryGetValue(grp.Alias, out var so) && grp.SortOrder != so)
            {
                grp.SortOrder = so;
                changed = true;
            }
        }
        return changed;
    }

    private bool EnsureInnstillingerGroup(IContentType ct, params string[] fieldAliasesToMove)
    {
        bool changed = false;

        if (!ct.PropertyGroups.Any(g => g.Alias == "innstillinger"))
        {
            ct.AddPropertyGroup("innstillinger", "Innstillinger");
            changed = true;
        }

        foreach (var alias in fieldAliasesToMove)
        {
            var prop = ct.PropertyTypes.FirstOrDefault(p => p.Alias == alias);
            if (prop == null) continue;

            var currentGroup = ct.PropertyGroups.FirstOrDefault(g =>
                g.PropertyTypes != null && g.PropertyTypes.Any(p => p.Alias == alias));
            if (currentGroup?.Alias == "innstillinger") continue;

            if (ct.MovePropertyType(alias, "innstillinger"))
                changed = true;
        }

        return changed;
    }

    private bool SetPropertySortOrders(IContentType ct, params (string alias, int order)[] orders)
    {
        bool changed = false;
        foreach (var (alias, order) in orders)
        {
            var prop = ct.PropertyTypes.FirstOrDefault(p => p.Alias == alias);
            if (prop != null && prop.SortOrder != order)
            {
                prop.SortOrder = order;
                changed = true;
            }
        }
        return changed;
    }

    private void MigrateArtikkelType()
    {
        var ct = _contentTypeService.Get("artikkel");
        if (ct == null) return;

        // Migrate block list data type
        var prop = ct.PropertyTypes.FirstOrDefault(p => p.Alias == "innhold");
        if (prop != null && prop.DataTypeId != _blockListArtikkelDt.Id)
        {
            prop.DataTypeId = _blockListArtikkelDt.Id;
        }

        bool changed = false;

        // Add Artikkelhode fields if missing (idempotent)
        if (!ct.PropertyTypes.Any(p => p.Alias == "ingress"))
        {
            ct.AddPropertyType(Prop("ingress", "Ingress", _textAreaDt, mandatory: true, description: "Kort introduksjonstekst som vises under tittelen."), "innhold");
            changed = true;
        }
        if (!ct.PropertyTypes.Any(p => p.Alias == "artikkelBilde"))
        {
            ct.AddPropertyType(Prop("artikkelBilde", "Hovedbilde", _mediaPickerDt, description: "Hovedbilde som vises ved siden av tittelen (eller under på mobil)."), "innhold");
            changed = true;
        }
        if (!ct.PropertyTypes.Any(p => p.Alias == "bildeAlt"))
        {
            ct.AddPropertyType(Prop("bildeAlt", "Alternativ tekst for bilde", _textStringDt, description: "Beskriver bildet for skjermlesere. La stå tom hvis bildet kun er dekorativt."), "innhold");
            changed = true;
        }
        // bakgrunn (farge) is owned by EnforceBakgrunnScope(), applies to the rich article template (artikkel + eksempel).
        if (EnsureInnstillingerGroup(ct, "slug")) changed = true;
        if (SetPropertySortOrders(ct,
            ("tittel", 1), ("ingress", 2), ("artikkelBilde", 3), ("bildeAlt", 4), ("innhold", 5),
            ("slug", 1))) changed = true;
        if (SetStandardGroupSortOrders(ct)) changed = true;

        if (changed)
            SaveContentType(ct);
    }

    private IContentType CreateSide()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "side",
            Name = "Side",
            Description = "Generelle sider (cookies, personvern, tilgjengelighet osv.)",
            Icon = "icon-document",
            AllowedAsRoot = false,
        };
        ct.AddPropertyGroup("innhold", "Innhold");
        AddArtikkelhodeFields(ct);
        ct.AddPropertyType(Prop("innhold", "Innhold", _blockListArtikkelDt, description: "Hovedinnhold", sortOrder: 5), "innhold");

        ct.AddPropertyGroup("seo", "SEO");
        ct.AddPropertyType(Prop("seoTittel", "SEO-tittel", _textStringDt, description: "Overstyr tittel i søkeresultater og sosiale medier"), "seo");
        ct.AddPropertyType(Prop("seoBeskrivelse", "SEO-beskrivelse", _textAreaDt, description: "Overstyr beskrivelse i søkeresultater og sosiale medier"), "seo");
        ct.AddPropertyType(Prop("seoBilde", "SEO-bilde", _mediaPickerDt, description: "Bilde som vises ved deling på sosiale medier"), "seo");
        SetStandardGroupSortOrders(ct);
        SaveContentType(ct);
        return ct;
    }

    private IContentType CreateEksempel()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "eksempel",
            Name = "Eksempel",
            Description = "Eksempler fra offentlig sektor",
            Icon = "icon-science",
            AllowedAsRoot = false,
        };
        ct.AddPropertyGroup("innhold", "Innhold");
        AddArtikkelhodeFields(ct);
        ct.AddPropertyType(Prop("innhold", "Innhold", _blockListEksempelDt, description: "Hovedinnhold", sortOrder: 5), "innhold");

        ct.AddPropertyGroup("seo", "SEO");
        ct.AddPropertyType(Prop("seoTittel", "SEO-tittel", _textStringDt, description: "Overstyr tittel i søkeresultater og sosiale medier"), "seo");
        ct.AddPropertyType(Prop("seoBeskrivelse", "SEO-beskrivelse", _textAreaDt, description: "Overstyr beskrivelse i søkeresultater og sosiale medier"), "seo");
        ct.AddPropertyType(Prop("seoBilde", "SEO-bilde", _mediaPickerDt, description: "Bilde som vises ved deling på sosiale medier"), "seo");
        SetStandardGroupSortOrders(ct);
        SaveContentType(ct);
        return ct;
    }

    private IContentType CreateEksemplerOversikt()
    {
        var eksempelType = _contentTypeService.Get("eksempel");
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "eksempler",
            Name = "Eksempler",
            Description = "Oversiktsside for eksempler. Redigerbart hode + eksempel-barn under.",
            Icon = "icon-science",
            AllowedAsRoot = true,
        };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("heroTittel", "Tittel", _textStringDt, mandatory: true, description: "Vises som overskrift på /eksempler", sortOrder: 1), "innhold");
        ct.AddPropertyType(Prop("heroIngress", "Ingress", _textAreaDt, description: "Kort introduksjonstekst under tittelen på /eksempler", sortOrder: 2), "innhold");
        ct.AddPropertyType(Prop("seksjoner", "Seksjoner", _blockListEksemplerSeksjonerDt, description: "Bygg opp /eksempler med fremhevet eksempel, grupper med 1–4 kolonner, relaterte lenker og kontakt-CTA. Reorder ved drag og drop.", sortOrder: 3), "innhold");

        ct.AddPropertyGroup("seo", "SEO");
        ct.AddPropertyType(Prop("seoTittel", "SEO-tittel", _textStringDt, description: "Overstyr tittel i søkeresultater og sosiale medier"), "seo");
        ct.AddPropertyType(Prop("seoBeskrivelse", "SEO-beskrivelse", _textAreaDt, description: "Overstyr beskrivelse i søkeresultater og sosiale medier"), "seo");
        ct.AddPropertyType(Prop("seoBilde", "SEO-bilde", _mediaPickerDt, description: "Bilde som vises ved deling på sosiale medier"), "seo");

        if (eksempelType != null)
        {
            ct.AllowedContentTypes = new[]
            {
                new ContentTypeSort(eksempelType.Key, 0, eksempelType.Alias)
            };
        }

        SaveContentType(ct);
        return ct;
    }

    private void MigrateEksemplerOversikt()
    {
        var ct = _contentTypeService.Get("eksempler");
        if (ct == null) return;
        bool changed = false;
        if (!ct.PropertyTypes.Any(p => p.Alias == "seksjoner"))
        {
            ct.AddPropertyType(Prop("seksjoner", "Seksjoner", _blockListEksemplerSeksjonerDt, description: "Bygg opp /eksempler med fremhevet eksempel, grupper med 1–4 kolonner, relaterte lenker og kontakt-CTA. Reorder ved drag og drop.", sortOrder: 3), "innhold");
            changed = true;
        }
        // The ingress on the overview page itself is dropped (Lars). The Fremhevet module has its own ingress.
        if (RemoveProp(ct, "heroIngress")) changed = true;
        if (changed)
        {
            SaveContentType(ct);
            Console.WriteLine("ContentTypeComposer: Migrated eksempler oversikt (seksjoner, removed heroIngress)");
        }
    }

    // Add new fields to existing module element types (eksempel/forside).
    private void MigrateModulFelter()
    {
        var feat = _contentTypeService.Get("eksempelFeatured");
        if (feat != null && !feat.PropertyTypeExists("ingress"))
        {
            feat.AddPropertyType(Prop("ingress", "Ingress (overstyr)", _textAreaDt, description: "Standard: eksemplets egen ingress. Skriv her for å overstyre.", sortOrder: 2), "innhold");
            SaveContentType(feat);
        }
        var grp = _contentTypeService.Get("eksempelGruppe");
        if (grp != null && !grp.PropertyTypeExists("kortTag"))
        {
            grp.AddPropertyType(Prop("kortTag", "Merkelapp på kortene", _textStringDt, description: "Tekst på merkelappen øverst på hvert kort i gruppen. Standard: Eksempel", sortOrder: 9), "innhold");
            SaveContentType(grp);
        }
        var rel = _contentTypeService.Get("eksempelRelatert");
        if (rel != null)
        {
            bool changed = false;
            if (!rel.PropertyTypeExists("relatertTag1")) { rel.AddPropertyType(Prop("relatertTag1", "Merkelapp 1", _textStringDt, description: "Valgfri merkelapp på kort 1.", sortOrder: 3), "innhold"); changed = true; }
            if (!rel.PropertyTypeExists("relatertTag2")) { rel.AddPropertyType(Prop("relatertTag2", "Merkelapp 2", _textStringDt, description: "Valgfri merkelapp på kort 2.", sortOrder: 5), "innhold"); changed = true; }
            if (!rel.PropertyTypeExists("relatertTag3")) { rel.AddPropertyType(Prop("relatertTag3", "Merkelapp 3", _textStringDt, description: "Valgfri merkelapp på kort 3.", sortOrder: 7), "innhold"); changed = true; }
            if (changed) SaveContentType(rel);
        }
        var aktuelt = _contentTypeService.Get("forsideAktuelt");
        if (aktuelt != null && !aktuelt.PropertyTypeExists("fremhevetArtikkel"))
        {
            aktuelt.AddPropertyType(Prop("fremhevetArtikkel", "Fremhevet artikkel", _contentPickerDt, description: "Artikkelen som vises stort øverst. La stå tom for å ikke vise en stor artikkel.", sortOrder: 1), "innhold");
            SaveContentType(aktuelt);
        }
    }

    private IContentType CreateArtiklerOversikt()
    {
        var artikkelType = _contentTypeService.Get("artikkel");
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "artikler",
            Name = "Artikler",
            Description = "Oversiktsside for artikler. Redigerbart hode + artikkel-barn under.",
            Icon = "icon-newspaper-alt",
            AllowedAsRoot = true,
        };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("heroTittel", "Tittel", _textStringDt, description: "Vises som overskrift på /artikler. Default er 'Aktuelt' hvis tom.", sortOrder: 1), "innhold");
        ct.AddPropertyType(Prop("heroSubtittel", "Subtittel", _textStringDt, description: "Kort støttetekst under tittelen. Kan stå tom.", sortOrder: 2), "innhold");
        ct.AddPropertyType(Prop("featuredArtikkel", "Fremhevet artikkel", _contentPickerDt, description: "Velg artikkel som vises stort øverst. Tom = bruk nyeste automatisk. Brukes når Seksjoner er tom.", sortOrder: 3), "innhold");
        ct.AddPropertyType(Prop("seksjoner", "Seksjoner", _blockListArtiklerSeksjonerDt, description: "Bygg opp /artikler med fremhevet artikkel, kort-grupper (1–4 kolonner) og merkelapp-kort. Reorder ved drag og drop. La stå tom for automatisk visning.", sortOrder: 4), "innhold");

        ct.AddPropertyGroup("seo", "SEO");
        ct.AddPropertyType(Prop("seoTittel", "SEO-tittel", _textStringDt, description: "Overstyr tittel i søkeresultater og sosiale medier"), "seo");
        ct.AddPropertyType(Prop("seoBeskrivelse", "SEO-beskrivelse", _textAreaDt, description: "Overstyr beskrivelse i søkeresultater og sosiale medier"), "seo");
        ct.AddPropertyType(Prop("seoBilde", "SEO-bilde", _mediaPickerDt, description: "Bilde som vises ved deling på sosiale medier"), "seo");

        if (artikkelType != null)
        {
            ct.AllowedContentTypes = new[]
            {
                new ContentTypeSort(artikkelType.Key, 0, artikkelType.Alias)
            };
        }

        SaveContentType(ct);
        return ct;
    }

    private void MigrateArtiklerToOversikt()
    {
        var ct = _contentTypeService.Get("artikler");
        if (ct == null) return;

        bool changed = false;

        if (!ct.PropertyGroups.Any(g => g.Alias == "innhold"))
        {
            ct.AddPropertyGroup("innhold", "Innhold");
            changed = true;
        }
        if (!ct.PropertyTypeExists("heroTittel"))
        {
            ct.AddPropertyType(Prop("heroTittel", "Tittel", _textStringDt, description: "Vises som overskrift på /artikler. Default er 'Aktuelt' hvis tom.", sortOrder: 1), "innhold");
            changed = true;
        }
        if (!ct.PropertyTypeExists("heroSubtittel"))
        {
            ct.AddPropertyType(Prop("heroSubtittel", "Subtittel", _textStringDt, description: "Kort støttetekst under tittelen. Kan stå tom.", sortOrder: 2), "innhold");
            changed = true;
        }
        if (!ct.PropertyTypeExists("featuredArtikkel"))
        {
            ct.AddPropertyType(Prop("featuredArtikkel", "Fremhevet artikkel", _contentPickerDt, description: "Velg artikkel som vises stort øverst. Tom = bruk nyeste automatisk.", sortOrder: 3), "innhold");
            changed = true;
        }
        if (!ct.PropertyTypeExists("seoTittel"))
        {
            if (!ct.PropertyGroups.Any(g => g.Alias == "seo"))
                ct.AddPropertyGroup("seo", "SEO");
            ct.AddPropertyType(Prop("seoTittel", "SEO-tittel", _textStringDt, description: "Overstyr tittel i søkeresultater og sosiale medier"), "seo");
            ct.AddPropertyType(Prop("seoBeskrivelse", "SEO-beskrivelse", _textAreaDt, description: "Overstyr beskrivelse i søkeresultater og sosiale medier"), "seo");
            ct.AddPropertyType(Prop("seoBilde", "SEO-bilde", _mediaPickerDt, description: "Bilde som vises ved deling på sosiale medier"), "seo");
            changed = true;
        }
        if (!ct.PropertyTypeExists("seksjoner"))
        {
            ct.AddPropertyType(Prop("seksjoner", "Seksjoner", _blockListArtiklerSeksjonerDt, description: "Bygg opp /artikler med fremhevet artikkel, kort-grupper (1–4 kolonner) og merkelapp-kort. Reorder ved drag og drop. La stå tom for automatisk visning.", sortOrder: 4), "innhold");
            changed = true;
        }

        if (changed)
        {
            SaveContentType(ct);
            Console.WriteLine("ContentTypeComposer: Migrated artikler container to editable overview page");
        }
    }

    private IContentType CreateVeiledningGuide()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "veiledningGuide",
            Name = "Veiledning Guide",
            Description = "Oversiktsside for en veiledningsguide",
            Icon = "icon-book-alt",
            AllowedAsRoot = false,
        };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("tittel", "Tittel", _textStringDt, mandatory: true, sortOrder: 1), "innhold");
        ct.AddPropertyType(Prop("ingress", "Ingress", _textAreaDt, mandatory: true, description: "Kort introduksjonstekst som vises under tittelen.", sortOrder: 2), "innhold");
        ct.AddPropertyType(Prop("innholdBlokker", "Innhold", _blockListVeiledningGuideDt, description: "Moduler som vises på guide-oversikten (tekst, trekkspill, obs).", sortOrder: 3), "innhold");
        ct.AddPropertyType(Prop("stegGruppeTittler", "Stegtitler", _textAreaDt, description: "Tittel per steg-gruppe, én per linje.", sortOrder: 4), "innhold");

        ct.AddPropertyGroup("innstillinger", "Innstillinger");
        ct.AddPropertyType(Prop("slug", "Slug", _textStringDt, description: "URL-vennlig identifikator. La stå tom for å generere automatisk fra tittelen.", sortOrder: 1), "innstillinger");

        ct.AddPropertyGroup("seo", "SEO");
        ct.AddPropertyType(Prop("seoTittel", "SEO-tittel", _textStringDt), "seo");
        ct.AddPropertyType(Prop("seoBeskrivelse", "SEO-beskrivelse", _textAreaDt), "seo");
        ct.AddPropertyType(Prop("seoBilde", "SEO-bilde", _mediaPickerDt), "seo");
        SetStandardGroupSortOrders(ct);
        SaveContentType(ct);
        return ct;
    }

    private void MigrateVeiledningGuideStegtitler()
    {
        var ct = _contentTypeService.Get("veiledningGuide");
        if (ct == null) return;

        const string description = "Tittel per steg-gruppe, én per linje.";
        var prop = ct.PropertyTypes.FirstOrDefault(p => p.Alias == "stegGruppeTittler");
        if (prop == null)
        {
            ct.AddPropertyType(Prop("stegGruppeTittler", "Stegtitler", _textAreaDt, description: description), "innhold");
            SaveContentType(ct);
            Console.WriteLine("ContentTypeComposer: Added stegGruppeTittler to veiledningGuide");
            return;
        }
        if (prop.Description != description)
        {
            prop.Description = description;
            SaveContentType(ct);
        }
    }

    private IContentType CreateVeiledningSteg()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "veiledningSteg",
            Name = "Veiledning Steg",
            Description = "Et steg i en veiledningsguide",
            Icon = "icon-document",
            AllowedAsRoot = false,
        };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("tittel", "Tittel", _textStringDt, mandatory: true, sortOrder: 1), "innhold");
        ct.AddPropertyType(Prop("ingress", "Ingress", _textAreaDt, description: "Valgfri. Stegsider bruker brødtekst-modul i stedet (Dorte).", sortOrder: 2), "innhold");
        ct.AddPropertyType(Prop("innholdBlokker", "Innhold", _blockListVeiledningStegDt, description: "Moduler som utgjør innholdet i steget (tekst, info, eksempel, obs, trekkspill).", sortOrder: 3), "innhold");

        ct.AddPropertyGroup("innstillinger", "Innstillinger");
        ct.AddPropertyType(Prop("slug", "Slug", _textStringDt, description: "URL-vennlig identifikator. La stå tom for å generere automatisk fra tittelen.", sortOrder: 1), "innstillinger");
        ct.AddPropertyType(Prop("guideSlug", "Guide-slug", _textStringDt, description: "Settes automatisk fra guiden ved lagring. Trenger ikke fylles ut.", sortOrder: 2), "innstillinger");
        ct.AddPropertyType(Prop("steg", "Steg", _numericDt, mandatory: true, description: "Stegnummer (1, 2, 3...)", sortOrder: 3), "innstillinger");
        ct.AddPropertyType(Prop("understeg", "Understeg", _numericDt, mandatory: true, description: "Understeg-nummer (1, 2, 3...)", sortOrder: 4), "innstillinger");
        SetStandardGroupSortOrders(ct);
        SaveContentType(ct);
        return ct;
    }

    private IContentType CreateStegartikkel()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "stegartikkel",
            Name = "Stegartikkel",
            Description = "Supplerende artikkel under et veiledningssteg",
            Icon = "icon-document",
            AllowedAsRoot = false,
        };
        ct.AddPropertyGroup("innhold", "Innhold");
        AddArtikkelhodeFields(ct);
        ct.AddPropertyType(Prop("innhold", "Innhold", _blockListArtikkelDt, description: "Hovedinnhold", sortOrder: 5), "innhold");

        ct.AddPropertyGroup("seo", "SEO");
        ct.AddPropertyType(Prop("seoTittel", "SEO-tittel", _textStringDt, description: "Overstyr tittel i søkeresultater og sosiale medier"), "seo");
        ct.AddPropertyType(Prop("seoBeskrivelse", "SEO-beskrivelse", _textAreaDt, description: "Overstyr beskrivelse i søkeresultater og sosiale medier"), "seo");
        ct.AddPropertyType(Prop("seoBilde", "SEO-bilde", _mediaPickerDt, description: "Bilde som vises ved deling på sosiale medier"), "seo");
        SetStandardGroupSortOrders(ct);
        SaveContentType(ct);
        return ct;
    }

    private void MigrateVeiledningStegAllowedChildren()
    {
        var stegType = _contentTypeService.Get("veiledningSteg");
        var stegartikkelType = _contentTypeService.Get("stegartikkel");
        if (stegType == null || stegartikkelType == null) return;

        var current = stegType.AllowedContentTypes?.Select(a => a.Alias).ToList() ?? new List<string>();
        if (current.Contains("stegartikkel")) return;

        var existing = stegType.AllowedContentTypes?.ToList() ?? new List<ContentTypeSort>();
        existing.Add(new ContentTypeSort(stegartikkelType.Key, existing.Count, stegartikkelType.Alias));
        stegType.AllowedContentTypes = existing;
        SaveContentType(stegType);
        Console.WriteLine("ContentTypeComposer: Allowed stegartikkel under veiledningSteg");
    }

    private IContentType CreateKalenderhendelse()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "kalenderhendelse",
            Name = "Kalenderhendelse",
            Description = "Arrangement, workshop eller frokostseminar",
            Icon = "icon-calendar",
            AllowedAsRoot = false,
        };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("digdirLenke", "Lenke til arrangement på digdir.no", _urlDt, description: DigdirLinkDescription, sortOrder: 0), "innhold");
        ct.AddPropertyType(Prop("tittel", "Tittel", _textStringDt, sortOrder: 1), "innhold");
        ct.AddPropertyType(Prop("type", "Merkelapp", _textStringDt, description: "Kommaseparert, f.eks. \"Frokostseminar, Offentlig\". Vises som merkelapp(er) på kortet.", sortOrder: 2), "innhold");
        ct.AddPropertyType(Prop("ingress", "Ingress", _textAreaDt, description: "Kort beskrivelse for kortvisning.", sortOrder: 3), "innhold");
        ct.AddPropertyType(Prop("detaljertBeskrivelse", "Detaljert beskrivelse", _richTextDt, description: "Vises på enkeltsiden og i featured-boksen.", sortOrder: 4), "innhold");
        ct.AddPropertyType(Prop("startDato", "Startdato", _datePickerDt, description: RequiredUnlessDigdir, sortOrder: 5), "innhold");
        ct.AddPropertyType(Prop("sluttDato", "Sluttdato", _datePickerDt, description: "Fyll ut ved flere dager.", sortOrder: 6), "innhold");
        ct.AddPropertyType(Prop("tid", "Tid", _textStringDt, description: "Klokkeslett, f.eks. \"09:00-11:00\" eller \"Hele dagen\".", sortOrder: 7), "innhold");
        ct.AddPropertyType(Prop("sted", "Sted", _textStringDt, description: "Fysisk adresse eller \"Digitalt\".", sortOrder: 8), "innhold");
        ct.AddPropertyType(Prop("arrangor", "Arrangør", _textStringDt, description: "Hvem som arrangerer, f.eks. \"Digdir\". La stå tom for å skjule arrangør på siden.", sortOrder: 9), "innhold");
        ct.AddPropertyType(Prop("lenke", "Lenke", _textStringDt, description: "URL til påmelding eller mer info.", sortOrder: 10), "innhold");
        ct.AddPropertyType(Prop("pris", "Pris", _textStringDt, description: "F.eks. \"Gratis\" eller \"1 500 kr\". La stå tom for å skjule pris på siden.", sortOrder: 11), "innhold");

        ct.AddPropertyGroup("innstillinger", "Innstillinger");
        ct.AddPropertyType(Prop("slug", "Slug", _textStringDt, description: "URL-vennlig identifikator.", sortOrder: 1), "innstillinger");
        SetStandardGroupSortOrders(ct);
        SaveContentType(ct);
        return ct;
    }

    private const string DigdirLinkDescription = "Lim inn adressen til et arrangement på digdir.no, f.eks. https://www.digdir.no/datadeling/samt-bu-markedsdialog/8557. Tittel, dato og sted hentes da fra digdir.no, og kortet i kalenderen lenker dit. Tittel, startdato og slug kan da stå tomme.";
    private const string RequiredUnlessDigdir = "Påkrevd når arrangementet ikke hentes fra digdir.no.";

    // type -> Merkelapp (comma-separated), and tagger is dropped (merged with merkelapp).
    // pris added afterwards (optional, #460), arrangor likewise (#717).
    private void MigrateKalenderhendelse()
    {
        var ct = _contentTypeService.Get("kalenderhendelse");
        if (ct == null) return;
        bool changed = false;
        changed |= SetPropLabel(ct, "type", "Merkelapp");
        changed |= SetPropDescription(ct, "type", "Kommaseparert, f.eks. \"Frokostseminar, Offentlig\". Vises som merkelapp(er) på kortet.");
        changed |= RemoveProp(ct, "tagger");
        if (!ct.PropertyTypeExists("pris"))
        {
            ct.AddPropertyType(Prop("pris", "Pris", _textStringDt, description: "F.eks. \"Gratis\" eller \"1 500 kr\". La stå tom for å skjule pris på siden.", sortOrder: 11), "innhold");
            changed = true;
        }
        if (!ct.PropertyTypeExists("arrangor"))
        {
            ct.AddPropertyType(Prop("arrangor", "Arrangør", _textStringDt, description: "Hvem som arrangerer, f.eks. \"Digdir\". La stå tom for å skjule arrangør på siden.", sortOrder: 9), "innhold");
            changed = true;
        }
        changed |= AddDigdirLink(ct);
        if (changed) SaveContentType(ct);
    }

    // An event can be fetched from digdir.no, and then tittel and startDato come from there.
    // KalenderhendelsePublishValidator requires startDato when the link is empty.
    private bool AddDigdirLink(IContentType ct)
    {
        bool changed = false;
        if (!ct.PropertyTypeExists("digdirLenke"))
        {
            ct.AddPropertyType(Prop("digdirLenke", "Lenke til arrangement på digdir.no", _urlDt, description: DigdirLinkDescription, sortOrder: 0), "innhold");
            changed = true;
        }
        foreach (var alias in new[] { "tittel", "startDato", "slug" })
            changed |= SetPropMandatory(ct, alias, false);
        changed |= SetPropDescription(ct, "startDato", RequiredUnlessDigdir);
        return changed;
    }

    private IContentType CreateKalender()
    {
        var hendelseType = _contentTypeService.Get("kalenderhendelse");
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "kalender",
            Name = "Kalender",
            Description = "Navigasjonsside for arrangementer",
            Icon = "icon-calendar",
            AllowedAsRoot = true,
        };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("tittel", "Tittel", _textStringDt, mandatory: true, sortOrder: 1), "innhold");
        ct.AddPropertyType(Prop("ingress", "Ingress", _textAreaDt, mandatory: true, description: "Kort introduksjonstekst som vises under tittelen.", sortOrder: 2), "innhold");
        ct.AddPropertyType(Prop("featuredHendelse", "Fremhevet arrangement", _contentPickerDt, description: "Velg hvilken hendelse som vises i den store boksen på toppen.", sortOrder: 3), "innhold");

        ct.AddPropertyGroup("seo", "SEO");
        ct.AddPropertyType(Prop("seoTittel", "SEO-tittel", _textStringDt), "seo");
        ct.AddPropertyType(Prop("seoBeskrivelse", "SEO-beskrivelse", _textAreaDt), "seo");
        ct.AddPropertyType(Prop("seoBilde", "SEO-bilde", _mediaPickerDt), "seo");

        if (hendelseType != null)
        {
            ct.AllowedContentTypes = new[]
            {
                new ContentTypeSort(hendelseType.Key, 0, hendelseType.Alias),
            };
        }
        SetStandardGroupSortOrders(ct);
        SaveContentType(ct);
        return ct;
    }

    private IContentType CreateEnkelVeiledning()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "enkelVeiledning",
            Name = "Enkel veiledningsmal",
            Description = "Veiledning som artikkel — uten understeg eller flersides struktur. Bruk denne når veiledningen er én side med løpende innhold.",
            Icon = "icon-readonly",
            AllowedAsRoot = false,
        };
        ct.AddPropertyGroup("innhold", "Innhold");
        AddArtikkelhodeFields(ct);
        ct.AddPropertyType(Prop("innhold", "Innhold", _blockListArtikkelDt, description: "Hovedinnhold — samme moduler som artikler.", sortOrder: 5), "innhold");

        ct.AddPropertyGroup("seo", "SEO");
        ct.AddPropertyType(Prop("seoTittel", "SEO-tittel", _textStringDt, description: "Overstyr tittel i søkeresultater og sosiale medier"), "seo");
        ct.AddPropertyType(Prop("seoBeskrivelse", "SEO-beskrivelse", _textAreaDt, description: "Overstyr beskrivelse i søkeresultater og sosiale medier"), "seo");
        ct.AddPropertyType(Prop("seoBilde", "SEO-bilde", _mediaPickerDt, description: "Bilde som vises ved deling på sosiale medier"), "seo");
        SetStandardGroupSortOrders(ct);
        SaveContentType(ct);
        return ct;
    }

    /// <summary>
    /// DEPRECATED: omOssSeksjon was a standalone child content type under omOss.
    /// Replaced by omOssBlokk (element type) inside a Block List on omOss.
    /// Existing omOssSeksjon content is migrated by MigrateOmOssToBlocks.
    /// </summary>
    private IContentType CreateOmOssSeksjon()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "omOssSeksjon",
            Name = "Om Oss Seksjon (utgår)",
            Description = "Utgår — bruk seksjon-blokker på Om Oss i stedet",
            Icon = "icon-document",
            AllowedAsRoot = false,
        };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("tittel", "Tittel", _textStringDt, mandatory: true), "innhold");
        ct.AddPropertyType(Prop("slug", "Slug", _textStringDt, mandatory: true), "innhold");
        ct.AddPropertyType(Prop("tekst", "Tekst", _richTextDt, mandatory: true), "innhold");
        ct.AddPropertyType(Prop("bilde", "Bilde", _mediaPickerDt, mandatory: true), "innhold");
        ct.AddPropertyType(Prop("rekkefolge", "Rekkefølge", _numericDt), "innhold");
        SaveContentType(ct);
        return ct;
    }

    /// <summary>
    /// Replacement for omOssSeksjon — a draggable block on Om Oss.
    /// </summary>
    private IContentType CreateOmOssBlokkElement()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "omOssBlokk",
            Name = "Om Oss Seksjon",
            Description = "En seksjon på Om Oss-siden. Tittel, tekst og valgfritt bilde.",
            Icon = "icon-document",
            IsElement = true,
        };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("tittel", "Tittel", _textStringDt, mandatory: true), "innhold");
        ct.AddPropertyType(Prop("tekst", "Tekst", _richTextDt, mandatory: true), "innhold");
        ct.AddPropertyType(Prop("bilde", "Bilde", _mediaPickerDt), "innhold");
        ct.AddPropertyType(Prop("bildeAlt", "Alternativ tekst for bilde", _textStringDt, description: "Beskriver bildet for skjermlesere. La stå tom hvis bildet kun er dekorativt."), "innhold");
        SaveContentType(ct);
        return ct;
    }

    private IContentType CreateOmOss()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "omOss",
            Name = "Om Oss",
            Description = "Om Oss-siden",
            Icon = "icon-umb-members",
            AllowedAsRoot = false,  // lives under Sider container
        };

        // Om Oss uses the rich article template: the same artikkelhode and the same module block list as artikkel
        // (Lars + designers 2026-06-05). Farge is added by EnforceBakgrunnScope.
        ct.AddPropertyGroup("innhold", "Innhold");
        AddArtikkelhodeFields(ct);
        ct.AddPropertyType(Prop("innhold", "Innhold", _blockListArtikkelDt, description: "Hovedinnhold", sortOrder: 5), "innhold");

        ct.AddPropertyGroup("seo", "SEO");
        ct.AddPropertyType(Prop("seoTittel", "SEO-tittel", _textStringDt, description: "Overstyr tittel i søkeresultater og sosiale medier"), "seo");
        ct.AddPropertyType(Prop("seoBeskrivelse", "SEO-beskrivelse", _textAreaDt, description: "Overstyr beskrivelse i søkeresultater og sosiale medier"), "seo");
        ct.AddPropertyType(Prop("seoBilde", "SEO-bilde", _mediaPickerDt, description: "Bilde som vises ved deling på sosiale medier"), "seo");

        // No allowed children, the content lives as modules on the page
        ct.AllowedContentTypes = Array.Empty<ContentTypeSort>();

        SetStandardGroupSortOrders(ct);
        SaveContentType(ct);
        return ct;
    }

    private void MigrateOmOss()
    {
        var ct = _contentTypeService.Get("omOss");
        if (ct == null) return;

        bool changed = false;

        // Rebuild Om Oss as the rich article template (Lars + designers 2026-06-05): the same artikkelhode and
        // the same module block list as artikkel. Farge is added by EnforceBakgrunnScope.
        if (!ct.PropertyGroups.Any(g => g.Alias == "innhold"))
        {
            ct.AddPropertyGroup("innhold", "Innhold");
            changed = true;
        }
        if (!ct.PropertyTypeExists("tittel"))
        {
            AddArtikkelhodeFields(ct);
            changed = true;
        }
        if (!ct.PropertyTypeExists("innhold"))
        {
            ct.AddPropertyType(Prop("innhold", "Innhold", _blockListArtikkelDt, description: "Hovedinnhold", sortOrder: 5), "innhold");
            changed = true;
        }

        // Remove old Om Oss specific fields. Destructive: old content (hero/intro/misjon/seksjoner)
        // must be moved to the modules by an editor.
        foreach (var alias in new[] { "heroTittel", "heroUndertittel", "introTekst", "misjonTekst", "seksjoner" })
        {
            if (ct.PropertyTypeExists(alias))
            {
                ct.RemovePropertyType(alias);
                changed = true;
            }
        }

        if (ct.AllowedContentTypes != null && ct.AllowedContentTypes.Any())
        {
            ct.AllowedContentTypes = Array.Empty<ContentTypeSort>();
            changed = true;
        }

        if (SetStandardGroupSortOrders(ct)) changed = true;

        if (changed)
            SaveContentType(ct);
    }

    private IContentType CreateSandkasse()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "sandkasse",
            Name = "Sandkasse",
            Description = "Sandkasse-siden.",
            Icon = "icon-science",
            AllowedAsRoot = false,
        };

        ct.AddPropertyGroup("innhold", "Innhold");
        AddArtikkelhodeFields(ct);
        ct.AddPropertyType(Prop("innhold", "Innhold", _blockListArtikkelDt, description: "Bygg opp siden med artikkelmoduler (tekst, prosess-steg, trekkspill, osv.).", sortOrder: 10), "innhold");

        ct.AddPropertyGroup("seo", "SEO");
        ct.AddPropertyType(Prop("seoTittel", "SEO-tittel", _textStringDt, description: "Overstyr tittel i søkeresultater og sosiale medier"), "seo");
        ct.AddPropertyType(Prop("seoBeskrivelse", "SEO-beskrivelse", _textAreaDt, description: "Overstyr beskrivelse i søkeresultater og sosiale medier"), "seo");
        ct.AddPropertyType(Prop("seoBilde", "SEO-bilde", _mediaPickerDt, description: "Bilde som vises ved deling på sosiale medier"), "seo");

        SaveContentType(ct);
        return ct;
    }

    /// <summary>
    /// Brings an existing sandkasse content type up to the new article-style schema:
    /// drops the old fixed sections (hero/hvem/prosess/resultat/faq tabs and their fields)
    /// and adds the Artikkelhode fields + a single innhold block list pointing at the
    /// shared Block List - Artikkel Innhold data type. Idempotent.
    /// </summary>
    private void MigrateSandkasse()
    {
        var ct = _contentTypeService.Get("sandkasse");
        if (ct == null) return;

        bool changed = false;

        // Lock down: must live under Sider, not at root
        if (ct.AllowedAsRoot)
        {
            ct.AllowedAsRoot = false;
            changed = true;
        }

        // Add Artikkelhode fields if missing
        var hodeFields = new[] { "tittel", "slug", "ingress", "artikkelBilde", "bildeAlt" };
        if (hodeFields.Any(f => !ct.PropertyTypeExists(f)))
        {
            // Ensure the "innhold" group exists before adding to it
            if (!ct.PropertyGroups.Any(g => g.Alias == "innhold"))
                ct.AddPropertyGroup("innhold", "Innhold");
            AddArtikkelhodeFields(ct);
            changed = true;
        }

        // Add the single innhold block list field if missing (alias collides — use innholdBlokker if needed)
        // Note: the existing field "innhold" is the property GROUP, not a property.
        if (!ct.PropertyTypeExists("innhold") || ct.PropertyTypes.First(p => p.Alias == "innhold").DataTypeId != _blockListArtikkelDt.Id)
        {
            // If a property with alias "innhold" exists with a different data type, swap it
            var existing = ct.PropertyTypes.FirstOrDefault(p => p.Alias == "innhold");
            if (existing == null)
            {
                ct.AddPropertyType(Prop("innhold", "Innhold", _blockListArtikkelDt, description: "Bygg opp siden med artikkelmoduler (tekst, prosess-steg, trekkspill, osv.).", sortOrder: 10), "innhold");
                changed = true;
            }
            else if (existing.DataTypeId != _blockListArtikkelDt.Id)
            {
                existing.DataTypeId = _blockListArtikkelDt.Id;
                changed = true;
            }
        }

        // Drop legacy property aliases that no longer make sense
        var legacyAliases = new[]
        {
            "heroTittel", "heroTekst", "nedtelling",
            "hvemTittel", "hvemTekst", "hvemBilde",
            "prosessTittel", "prosessSteg",
            "resultatTittel", "resultatTekst", "resultatBilde",
            "faqTittel", "faqSeksjoner",
        };
        foreach (var alias in legacyAliases)
        {
            var p = ct.PropertyTypes.FirstOrDefault(x => x.Alias == alias);
            if (p != null)
            {
                ct.RemovePropertyType(alias);
                changed = true;
            }
        }

        // Drop legacy property GROUPS that are now empty
        foreach (var groupAlias in new[] { "hero", "hvem", "prosess", "resultat", "faq" })
        {
            var grp = ct.PropertyGroups.FirstOrDefault(g => g.Alias == groupAlias);
            if (grp != null)
            {
                ct.PropertyGroups.Remove(grp);
                changed = true;
            }
        }

        if (changed)
        {
            SaveContentType(ct);
            Console.WriteLine("ContentTypeComposer: Migrated sandkasse to article-style schema (Artikkelhode + innhold block list)");
        }
    }

    private IContentType CreateForside()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "forside",
            Name = "Forside",
            Description = "Forsiden av nettstedet",
            Icon = "icon-home",
            AllowedAsRoot = true,
        };

        // The forside is modularized: one block list field with modules (reorderable).
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("seksjoner", "Seksjoner", _blockListForsideDt, description: "Bygg opp forsiden ved å legge til moduler. Reorder ved drag og slipp."), "innhold");

        // Tab: SEO
        ct.AddPropertyGroup("seo", "SEO");
        ct.AddPropertyType(Prop("seoTittel", "SEO-tittel", _textStringDt, description: "Overstyr tittel i søkeresultater og sosiale medier"), "seo");
        ct.AddPropertyType(Prop("seoBeskrivelse", "SEO-beskrivelse", _textAreaDt, description: "Overstyr beskrivelse i søkeresultater og sosiale medier"), "seo");
        ct.AddPropertyType(Prop("seoBilde", "SEO-bilde", _mediaPickerDt, description: "Bilde som vises ved deling på sosiale medier"), "seo");

        SaveContentType(ct);
        return ct;
    }

    // --- Forside-moduler (block list) ---

    private IContentType CreateForsideHeroElement()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        { Alias = "forsideHero", Name = "Forside Hero", Description = "Hero-seksjon øverst på forsiden", Icon = "icon-home", IsElement = true };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("overskrift", "Overskrift", _richTextDtRestricted, mandatory: true, description: "Hovedteksten i hero-seksjonen. Bruk fet skrift for å fremheve ord."), "innhold");
        ct.AddPropertyType(Prop("komIGangTekst", "Kom i gang-ledetekst", _textStringDt, description: "Liten ledetekst foran lenken, f.eks. \"Kom i gang\"."), "innhold");
        ct.AddPropertyType(Prop("lenketekst", "Lenketekst", _textStringDt, description: "Standard: Hva er KI og hva kan du bruke det til?"), "innhold");
        ct.AddPropertyType(Prop("lenkeUrl", "Lenke-URL", _textStringDt, description: "Standard: /veiledning/hva-er-ki"), "innhold");
        ct.AddPropertyType(Prop("illustrasjon", "Illustrasjon", _mediaPickerDt), "innhold");
        SaveContentType(ct);
        return ct;
    }

    private IContentType CreateForsideAktueltElement()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        { Alias = "forsideAktuelt", Name = "Forside Aktuelt", Description = "Seksjon med artikler du velger selv", Icon = "icon-newspaper-alt", IsElement = true };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("overskrift", "Overskrift", _textStringDt, mandatory: true), "innhold");
        ct.AddPropertyType(Prop("fremhevetArtikkel", "Fremhevet artikkel", _contentPickerDt, description: "Artikkelen som vises stort øverst. La stå tom for å ikke vise en stor artikkel.", sortOrder: 1), "innhold");
        ct.AddPropertyType(Prop("kort", "Kort", _blockListForsideArtikkelKortDt, description: "Inntil tre artikler som vises som små kort under den store. La stå tom for å ikke vise kort."), "innhold");
        ct.AddPropertyType(Prop("lenketekst", "Lenketekst", _textStringDt, description: "Tekst på lenka nederst, for eksempel Se alle artikler. La stå tom for å skjule lenka."), "innhold");
        ct.AddPropertyType(Prop("lenkeUrl", "Lenke-URL", _textStringDt, description: "Standard: /artikler"), "innhold");
        SaveContentType(ct);
        return ct;
    }

    private IContentType CreateForsideArrangementerElement()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        { Alias = "forsideArrangementer", Name = "Forside Arrangementer", Description = "Seksjon med kommende arrangement (innhold hentes automatisk)", Icon = "icon-calendar", IsElement = true };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("overskrift", "Overskrift", _textStringDt, mandatory: true), "innhold");
        ct.AddPropertyType(Prop("arrangement", "Fremhevet arrangement", _contentPickerDt, description: "Standard: neste kommende arrangement", sortOrder: 1), "innhold");
        ct.AddPropertyType(Prop("lenketekst", "Lenketekst", _textStringDt, description: "Tekst på lenka nederst, for eksempel Se alle arrangementer. La stå tom for å skjule lenka."), "innhold");
        ct.AddPropertyType(Prop("lenkeUrl", "Lenke-URL", _textStringDt, description: "Standard: /kalender"), "innhold");
        SaveContentType(ct);
        return ct;
    }

    private IContentType CreateForsideVeiledningElement()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        { Alias = "forsideVeiledning", Name = "Forside Veiledning", Description = "Fremhevet veiledning på forsiden", Icon = "icon-book-alt", IsElement = true };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("veiledning", "Veiledning", _contentPickerDt, description: "Velg veiledningen kortet skal peke på. Gir standard tittel, ingress, bilde og lenke.", sortOrder: 0), "innhold");
        ct.AddPropertyType(Prop("label", "Label", _textStringDt, description: "Liten etikett over tittelen, f.eks. \"Veiledning\".", sortOrder: 1), "innhold");
        ct.AddPropertyType(Prop("tittel", "Lenketekst", _textStringDt, description: "Standard: tittelen til valgt veiledning.", sortOrder: 2), "innhold");
        ct.AddPropertyType(Prop("ingress", "Ingress", _textAreaDt, description: "Standard: ingressen til valgt veiledning.", sortOrder: 3), "innhold");
        ct.AddPropertyType(Prop("lenkeUrl", "Lenke-URL", _textStringDt, description: "Standard: lenken til valgt veiledning (ellers /veiledning).", sortOrder: 4), "innhold");
        ct.AddPropertyType(Prop("illustrasjon", "Illustrasjon", _mediaPickerDt, description: "Standard: bildet til valgt veiledning.", sortOrder: 5), "innhold");
        SaveContentType(ct);
        return ct;
    }

    private IContentType CreateForsideLaerAvAndreElement()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        { Alias = "forsideLaerAvAndre", Name = "Forside Lær av andre", Description = "Seksjon med eksempler (innhold hentes automatisk)", Icon = "icon-light-bulb", IsElement = true };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("overskrift", "Overskrift", _textStringDt, mandatory: true), "innhold");
        ct.AddPropertyType(Prop("kort", "Kort", _blockListForsideEksempelKortDt, description: "Velg eksempler. La stå tom for å vise nyeste automatisk."), "innhold");
        ct.AddPropertyType(Prop("kortTag", "Merkelapp på kortene", _textStringDt, description: "Tekst på merkelappen øverst på hvert eksempelkort. Standard: Eksempel"), "innhold");
        ct.AddPropertyType(Prop("lenketekst", "Lenketekst", _textStringDt, description: "Tekst på lenka nederst, for eksempel Se alle eksempler. La stå tom for å skjule lenka."), "innhold");
        ct.AddPropertyType(Prop("lenkeUrl", "Lenke-URL", _textStringDt, description: "Standard: /eksempler"), "innhold");
        SaveContentType(ct);
        return ct;
    }

    private IContentType CreateForsideArtikkelKortElement()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        { Alias = "forsideArtikkelKort", Name = "Forside Artikkelkort", Description = "Et kort som peker på en artikkel på forsiden", Icon = "icon-newspaper-alt", IsElement = true };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("artikkel", "Artikkel", _contentPickerDt, mandatory: true), "innhold");
        ct.AddPropertyType(Prop("ingress", "Ingress (overstyr)", _textAreaDt, description: "Standard: artikkelens egen ingress. Skriv her for å overstyre."), "innhold");
        SaveContentType(ct);
        return ct;
    }

    private IContentType CreateForsideEksempelKortElement()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        { Alias = "forsideEksempelKort", Name = "Forside Eksempelkort", Description = "Et kort som peker på et eksempel på forsiden", Icon = "icon-light-bulb", IsElement = true };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("eksempel", "Eksempel", _contentPickerDt, mandatory: true), "innhold");
        ct.AddPropertyType(Prop("ingress", "Ingress (overstyr)", _textAreaDt, description: "Standard: eksemplets egen ingress. Skriv her for å overstyre."), "innhold");
        SaveContentType(ct);
        return ct;
    }

    private IContentType CreateForsideSandkasseElement()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        { Alias = "forsideSandkasse", Name = "Forside Sandkasse", Description = "Sandkasse-CTA på forsiden", Icon = "icon-box", IsElement = true };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("overskrift", "Lenketekst", _textStringDt, mandatory: true, description: "Klikkbar overskrift på sandkasse-kortet."), "innhold");
        ct.AddPropertyType(Prop("tekst", "Tekst", _textAreaDt, description: "Kort beskrivelse under overskriften."), "innhold");
        ct.AddPropertyType(Prop("lenkeUrl", "Lenke-URL", _textStringDt, description: "Standard: /sandkasse"), "innhold");
        ct.AddPropertyType(Prop("illustrasjon", "Illustrasjon", _mediaPickerDt), "innhold");
        SaveContentType(ct);
        return ct;
    }

    private IContentType CreateForsideForstaLenkeElement()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        { Alias = "forsideForstaLenke", Name = "Forstå regelverket-lenke", Description = "En lenke som peker på en veiledning eller artikkel", Icon = "icon-link", IsElement = true };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("lenke", "Lenke", _contentPickerDt, mandatory: true, description: "Velg veiledning eller artikkel. Tittel og lenke hentes automatisk."), "innhold");
        SaveContentType(ct);
        return ct;
    }

    private IContentType CreateForsideForstaRegelverketElement()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        { Alias = "forsideForstaRegelverket", Name = "Forstå regelverket", Description = "Enkel lenkeliste til veiledninger/artikler om regelverk", Icon = "icon-book-alt", IsElement = true };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("overskrift", "Overskrift", _textStringDt, description: "Standard: Forstå regelverket", sortOrder: 1), "innhold");
        ct.AddPropertyType(Prop("lenker", "Lenker", _blockListForstaLenkerDt, description: "Velg veiledninger/artikler som vises som enkel lenkeliste.", sortOrder: 2), "innhold");
        SaveContentType(ct);
        return ct;
    }

    // --- Veiledning Oversikt element types ---

    private IContentType CreateVeiledningKortElement()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "veiledningKort",
            Name = "Veiledning Kort",
            Description = "Et kort i veiledningsoversikten",
            Icon = "icon-thumbnail-list",
            IsElement = true,
        };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("tittel", "Tittel", _textStringDt, mandatory: true, sortOrder: 0), "innhold");
        ct.AddPropertyType(Prop("beskrivelse", "Beskrivelse", _textStringDt, sortOrder: 1), "innhold");
        ct.AddPropertyType(Prop("lenke", "Lenke", _contentPickerDt, description: "Velg veiledning, artikkel eller eksempel. Overstyrer URL-feltet. Bruk URL for eksterne lenker.", sortOrder: 2), "innhold");
        ct.AddPropertyType(Prop("url", "URL (ekstern lenke)", _textStringDt, sortOrder: 3), "innhold");
        ct.AddPropertyType(Prop("ikon", "Ikon", _textStringDt, description: "Ikonnavn fra Aksel (f.eks. HandHeart, Package)", sortOrder: 4), "innhold");
        SaveContentType(ct);
        return ct;
    }

    private void MigrateVeiledningKort()
    {
        var ct = _contentTypeService.Get("veiledningKort");
        if (ct == null) return;
        bool changed = false;
        if (!ct.PropertyTypeExists("ikon"))
        {
            ct.AddPropertyType(Prop("ikon", "Ikon", _textStringDt, description: "Ikonnavn fra Aksel (f.eks. HandHeart, Package)"), "innhold");
            changed = true;
        }
        // Link picker so the editor can click through to an internal veiledning/artikkel/eksempel
        // instead of pasting a URL (#513). Additive: the URL field and its values are kept.
        if (!ct.PropertyTypeExists("lenke"))
        {
            ct.AddPropertyType(Prop("lenke", "Lenke", _contentPickerDt, description: "Velg veiledning, artikkel eller eksempel. Overstyrer URL-feltet. Bruk URL for eksterne lenker."), "innhold");
            changed = true;
        }
        var url = ct.PropertyTypes.FirstOrDefault(p => p.Alias == "url");
        if (url != null && url.Name != "URL (ekstern lenke)") { url.Name = "URL (ekstern lenke)"; changed = true; }
        // Canonical order (picker right above URL) so the backoffice looks the same on fresh and migrated nodes.
        foreach (var (alias, order) in new[] { ("tittel", 0), ("beskrivelse", 1), ("lenke", 2), ("url", 3), ("ikon", 4) })
        {
            var pt = ct.PropertyTypes.FirstOrDefault(p => p.Alias == alias);
            if (pt != null && pt.SortOrder != order) { pt.SortOrder = order; changed = true; }
        }
        if (changed) SaveContentType(ct);
    }

    private IContentType CreateVerktoyKortElement()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "verktoyKort",
            Name = "Verktøy Kort",
            Description = "Et verktøy-kort i veiledningsoversikten",
            Icon = "icon-wrench",
            IsElement = true,
        };
        ct.AddPropertyGroup("innhold", "Innhold");
        ct.AddPropertyType(Prop("tittel", "Tittel", _textStringDt, mandatory: true), "innhold");
        ct.AddPropertyType(Prop("beskrivelse", "Beskrivelse", _textStringDt), "innhold");
        ct.AddPropertyType(Prop("url", "URL", _textStringDt), "innhold");
        ct.AddPropertyType(Prop("bilde", "Bilde", _mediaPickerDt), "innhold");
        ct.AddPropertyType(Prop("ikon", "Ikon", _textStringDt, description: "Ikonnavn fra Aksel (f.eks. HandHeart, Package)"), "innhold");
        SaveContentType(ct);
        return ct;
    }

    private void MigrateVerktoyKort()
    {
        var ct = _contentTypeService.Get("verktoyKort");
        if (ct == null) return;
        if (ct.PropertyTypeExists("ikon")) return;
        ct.AddPropertyType(Prop("ikon", "Ikon", _textStringDt, description: "Ikonnavn fra Aksel (f.eks. HandHeart, Package)"), "innhold");
        SaveContentType(ct);
    }

    private void MigrateSiderToAndreSider()
    {
        var ct = _contentTypeService.Get("sider");
        if (ct == null) return;
        if (ct.Name == "Andre sider" && ct.Icon == "icon-folder") return;
        ct.Name = "Andre sider";
        ct.Icon = "icon-folder";
        SaveContentType(ct);
        Console.WriteLine("ContentTypeComposer: Renamed sider container to 'Andre sider'");
    }

    /// <summary>
    /// The "Andre sider" container holds general CMS-editable pages (cookies, privacy,
    /// accessibility etc.). The primary child type is "side". Other existing CTs
    /// (omOss, sandkasse) are also allowed so that they can be moved in here in the CMS tree.
    /// Children of other containers (artikkel, eksempel, veiledningGuide etc.) are excluded.
    /// </summary>
    private void LockSiderContainer()
    {
        var ct = _contentTypeService.Get("sider");
        if (ct == null) return;

        var excluded = new HashSet<string>
        {
            "eksempel",
            "artikkel",
            "veiledningGuide",
            "veiledningSteg",
            "stegartikkel",
            "enkelVeiledning",
            "kalenderhendelse",
            "forside",
            "globaleInnstillinger",
            "sider", "artikler", "eksempler", "veiledninger", "kalender",
            "artikkelTekst", "artikkelInfoBoks", "artikkelHero", "artikkelBildeSeksjon",
            "artikkelTrekkspill", "artikkelSitat", "artikkelCallout", "artikkelFremheving",
            "artikkelProsessteg", "artikkelProsessStegItem", "artikkelByline",
            "artikkelInnholdFra", "artikkelKontaktkort", "omOssBlokk", "omOssSeksjon",
            "accordionSection", "tipItem", "eventItem", "sandkasseSteg", "sandkasseFaq",
            "veiledningKort", "verktoyKort", "tilgjengeligIkon"
        };

        // Collect every non-excluded, non-element content type
        var allTypes = _contentTypeService.GetAll().ToList();
        var allowed = allTypes
            .Where(t => !t.IsElement && !excluded.Contains(t.Alias))
            .Select((t, i) => new ContentTypeSort(t.Key, i, t.Alias))
            .ToArray();

        var current = ct.AllowedContentTypes?.OrderBy(a => a.Alias).Select(a => a.Alias).ToArray() ?? Array.Empty<string>();
        var want = allowed.OrderBy(a => a.Alias).Select(a => a.Alias).ToArray();
        if (current.SequenceEqual(want)) return;

        ct.AllowedContentTypes = allowed;
        SaveContentType(ct);
        Console.WriteLine($"ContentTypeComposer: Updated sider AllowedContentTypes — catch-all ({allowed.Length} types: {string.Join(", ", want)})");
    }

    private void MigrateVeiledningerContainer()
    {
        var ct = _contentTypeService.Get("veiledninger");
        if (ct == null) return;

        bool changed = false;

        // Rename type display name (singular)
        if (ct.Name != "Veiledning")
        {
            ct.Name = "Veiledning";
            changed = true;
        }

        var guideType = _contentTypeService.Get("veiledningGuide");
        var enkelType = _contentTypeService.Get("enkelVeiledning");
        if (guideType != null)
        {
            var list = new List<ContentTypeSort>
            {
                new(guideType.Key, 0, guideType.Alias),
            };
            if (enkelType != null)
                list.Add(new(enkelType.Key, 1, enkelType.Alias));

            var desired = list.ToArray();
            var current = ct.AllowedContentTypes?.OrderBy(a => a.Alias).Select(a => a.Alias).ToArray() ?? Array.Empty<string>();
            var want = desired.OrderBy(a => a.Alias).Select(a => a.Alias).ToArray();
            if (!current.SequenceEqual(want))
            {
                ct.AllowedContentTypes = desired;
                changed = true;
            }
        }

        if (changed)
        {
            SaveContentType(ct);
            Console.WriteLine("ContentTypeComposer: Migrated veiledninger container (name + allowed children)");
        }
    }

    /// <summary>
    /// Adds the same fields to "veiledninger" container that veiledningOversikt has,
    /// so the editor can edit the overview page directly on the container (one click instead of two).
    /// Idempotent.
    /// </summary>
    private void AddOversiktFieldsToVeiledninger()
    {
        var ct = _contentTypeService.Get("veiledninger");
        if (ct == null) return;

        bool changed = false;

        // Hero
        if (!ct.PropertyGroups.Any(g => g.Alias == "hero"))
        {
            ct.AddPropertyGroup("hero", "Hero");
            ct.AddPropertyType(Prop("heroLabel", "Hero-label", _textStringDt), "hero");
            ct.AddPropertyType(Prop("heroTittel", "Hero-tittel", _textStringDt), "hero");
            ct.AddPropertyType(Prop("heroTekst", "Hero-tekst", _textStringDt), "hero");
            ct.AddPropertyType(Prop("heroBilde", "Hero-bilde", _mediaPickerDt), "hero");
            changed = true;
        }
        // Seksjon 1 (shown as "Fremhevet veiledning og artikler" in the backoffice)
        if (!ct.PropertyGroups.Any(g => g.Alias == "seksjon1"))
        {
            ct.AddPropertyGroup("seksjon1", "Fremhevet veiledning og artikler");
            ct.AddPropertyType(Prop("seksjon1Tittel", "Tittel", _textStringDt), "seksjon1");
            ct.AddPropertyType(Prop("seksjon1Kort", "Kort", _blockListVeiledningKortDt), "seksjon1");
            changed = true;
        }
        // Seksjon 2 (shown as "Rik liste" in the backoffice)
        if (!ct.PropertyGroups.Any(g => g.Alias == "seksjon2"))
        {
            ct.AddPropertyGroup("seksjon2", "Rik liste");
            ct.AddPropertyType(Prop("seksjon2Tittel", "Tittel", _textStringDt), "seksjon2");
            ct.AddPropertyType(Prop("seksjon2Kort", "Kort", _blockListVeiledningKortDt), "seksjon2");
            changed = true;
        }
        // Seksjon 3 (shown as "Enkel liste" in the backoffice), a simple link list, only
        // tittel + URL are used in the frontend (the "Forstå regelverket" section). (#389)
        if (!ct.PropertyGroups.Any(g => g.Alias == "seksjon3"))
        {
            ct.AddPropertyGroup("seksjon3", "Enkel liste");
            ct.AddPropertyType(Prop("seksjon3Tittel", "Tittel", _textStringDt), "seksjon3");
            ct.AddPropertyType(Prop("seksjon3Kort", "Kort", _blockListVeiledningKortDt), "seksjon3");
            changed = true;
        }
        // Re-label to descriptive module names (Dorte, Figma board 2026-06-04). The aliases
        // are kept, so no data moves. Runs on every startup so that nodes created
        // with the old "Seksjon 1/2/3" names are updated too.
        foreach (var (alias, name) in new[] { ("seksjon1", "Fremhevet veiledning og artikler"), ("seksjon2", "Rik liste"), ("seksjon3", "Enkel liste") })
        {
            var grp = ct.PropertyGroups.FirstOrDefault(g => g.Alias == alias);
            if (grp != null && grp.Name != name) { grp.Name = name; changed = true; }
        }
        foreach (var (alias, name) in new[]
        {
            ("seksjon1Tittel", "Tittel"), ("seksjon1Kort", "Kort"),
            ("seksjon2Tittel", "Tittel"), ("seksjon2Kort", "Kort"),
            ("seksjon3Tittel", "Tittel"), ("seksjon3Kort", "Kort"),
        })
        {
            var pt = ct.PropertyTypes.FirstOrDefault(x => x.Alias == alias);
            if (pt != null && pt.Name != name) { pt.Name = name; changed = true; }
        }
        // The Verktøy section is gone from Figma, remove it from existing nodes
        foreach (var alias in new[] { "verktoyTittel", "verktoyKort" })
        {
            if (ct.PropertyTypes.Any(p => p.Alias == alias))
            {
                ct.RemovePropertyType(alias);
                changed = true;
            }
        }
        var verktoyGroup = ct.PropertyGroups.FirstOrDefault(g => g.Alias == "verktoy");
        if (verktoyGroup != null && verktoyGroup.PropertyTypes is { Count: 0 })
        {
            ct.PropertyGroups.Remove("verktoy");
            changed = true;
        }
        // Lær av andre: editorial merkelapp on the eksempel cards. The section is built
        // automatically in the frontend, so the field lives on the page (not on a module). Guard on
        // property, not group (same pattern as SEO below).
        if (!ct.PropertyTypeExists("eksempelKortTag"))
        {
            if (!ct.PropertyGroups.Any(g => g.Alias == "laerAvAndre"))
                ct.AddPropertyGroup("laerAvAndre", "Lær av andre");
            ct.AddPropertyType(Prop("eksempelKortTag", "Merkelapp på eksempelkort", _textStringDt, description: "Tekst på merkelappen på eksempelkortene i \"Lær av andre\". Standard: Eksempel"), "laerAvAndre");
            changed = true;
        }
        // SEO. Guard on property, not group: in prod the seo group was stored with an alias
        // that did not match "seo", so the group guard missed and AddPropertyGroup("seo") threw
        // "An item with the same key has already been added. Key: seo" -> the whole composer
        // stopped before the footer step (MigrateGlobaleInnstillinger). When seoTittel exists,
        // the group exists, so we skip safely. Same pattern as MigrateArtiklerToOversikt.
        if (!ct.PropertyTypeExists("seoTittel"))
        {
            if (!ct.PropertyGroups.Any(g => g.Alias == "seo"))
                ct.AddPropertyGroup("seo", "SEO");
            ct.AddPropertyType(Prop("seoTittel", "SEO-tittel", _textStringDt, description: "Overstyr tittel i søkeresultater og sosiale medier"), "seo");
            ct.AddPropertyType(Prop("seoBeskrivelse", "SEO-beskrivelse", _textAreaDt, description: "Overstyr beskrivelse i søkeresultater og sosiale medier"), "seo");
            ct.AddPropertyType(Prop("seoBilde", "SEO-bilde", _mediaPickerDt, description: "Bilde som vises ved deling på sosiale medier"), "seo");
            changed = true;
        }

        // Allowed children for "veiledninger" are owned by MigrateVeiledningerContainer (its own
        // step, runs before this one): it sets [veiledningGuide, enkelVeiledning] and thereby
        // implicitly removes the old veiledningOversikt type. Previously this method set
        // allowed children to ONLY veiledningGuide and threw enkelVeiledning out again on every
        // startup, so that "Enkel veiledningsmal" disappeared from the Create menu. We no longer
        // touch allowed children here.

        if (changed)
        {
            SaveContentType(ct);
            Console.WriteLine("ContentTypeComposer: Added oversikt fields to veiledninger container (no more separate Oversikt node)");
        }
    }

    private void MigrateVeiledningGuideAllowedChildren()
    {
        var guideType = _contentTypeService.Get("veiledningGuide");
        var stegType = _contentTypeService.Get("veiledningSteg");
        if (guideType == null || stegType == null) return;

        var current = guideType.AllowedContentTypes?.Select(a => a.Alias).ToList() ?? new List<string>();
        if (current.Contains("veiledningSteg")) return;

        var existing = guideType.AllowedContentTypes?.ToList() ?? new List<ContentTypeSort>();
        existing.Add(new ContentTypeSort(stegType.Key, existing.Count, stegType.Alias));
        guideType.AllowedContentTypes = existing;
        SaveContentType(guideType);
        Console.WriteLine("ContentTypeComposer: Allowed veiledningSteg under veiledningGuide");
    }

    private void MigrateForside()
    {
        var ct = _contentTypeService.Get("forside");
        if (ct == null) return;
        // Fully migrated: has the seksjoner field and no old flat fields left.
        if (ct.PropertyTypeExists("seksjoner") && !ct.PropertyTypeExists("heroOverskrift")) return;

        bool changed = false;

        // The forside is modularized (block list). Remove all old flat fields: Hero, Tre råd,
        // Sandkasse, Veiledning, Aktuelt, Arrangement, Footer (moved to globaleInnstillinger),
        // Rekkefølge (replaced by drag and drop in the block list). No content is lost.
        var legacyFields = new[]
        {
            "heroOverskrift", "heroTekst", "heroBilde",
            "raadTittel", "tips",
            "sandkasseTittel", "sandkasseTekst", "sandkasseUrl",
            "veiledningOverskrift",
            "veiledning1Tittel", "veiledning1Beskrivelse", "veiledning1Url",
            "veiledning2Tittel", "veiledning2Beskrivelse", "veiledning2Url",
            "aktueltOverskrift", "aktueltLenkeTekst", "aktueltLenkeUrl",
            "arrangementOverskrift", "arrangementKommendeTekst", "arrangementAvholdteTekst",
            "footerTittel", "footerBeskrivelse", "footerSosialInstagram", "footerSosialLinkedin", "footerSosialX",
            "footerLenke1Tekst", "footerLenke1Url", "footerLenke2Tekst", "footerLenke2Url",
            "footerLenke3Tekst", "footerLenke3Url", "footerLenke4Tekst", "footerLenke4Url",
            "footerLenke5Tekst", "footerLenke5Url",
            "rekkefolgeVeiledning", "rekkefolgeAktuelt", "rekkefolgeTreRaad", "rekkefolgeSandkasse", "rekkefolgeArrangement",
        };
        foreach (var alias in legacyFields)
        {
            if (ct.PropertyTypeExists(alias))
            {
                ct.RemovePropertyType(alias);
                changed = true;
            }
        }

        // Remove the empty old groups (same pattern as MigrateGlobaleInnstillinger).
        foreach (var groupAlias in new[] { "hero", "treRaad", "sandkassen", "veiledning", "aktuelt", "arrangement", "bunn", "rekkefolge" })
        {
            var grp = ct.PropertyGroups.FirstOrDefault(g => g.Alias == groupAlias);
            if (grp != null && grp.PropertyTypes is { Count: 0 })
            {
                ct.PropertyGroups.Remove(groupAlias);
                changed = true;
            }
        }

        // Add the block list field if it is missing.
        if (!ct.PropertyTypeExists("seksjoner"))
        {
            if (!ct.PropertyGroups.Any(g => g.Alias == "innhold"))
                ct.AddPropertyGroup("innhold", "Innhold");
            ct.AddPropertyType(Prop("seksjoner", "Seksjoner", _blockListForsideDt, description: "Bygg opp forsiden ved å legge til moduler. Reorder ved drag og slipp."), "innhold");
            changed = true;
        }

        if (changed)
        {
            SaveContentType(ct);
            Console.WriteLine("ContentTypeComposer: Modularized forside (block list, removed old flat fields)");
        }
    }

    // Additive: adds kort/lenketekst/lenkeUrl to existing forside element types.
    // Requires _blockListForsideArtikkelKortDt/_blockListForsideEksempelKortDt to be initialized first.
    private void MigrateForsideKortFelter()
    {
        var aktuelt = _contentTypeService.Get("forsideAktuelt");
        if (aktuelt != null)
        {
            bool changed = false;
            if (!aktuelt.PropertyTypeExists("kort"))
            {
                aktuelt.AddPropertyType(Prop("kort", "Kort", _blockListForsideArtikkelKortDt, description: "Inntil tre artikler som vises som små kort under den store. La stå tom for å ikke vise kort."), "innhold");
                changed = true;
            }
            if (!aktuelt.PropertyTypeExists("lenketekst"))
            {
                aktuelt.AddPropertyType(Prop("lenketekst", "Lenketekst", _textStringDt, description: "Tekst på lenka nederst, for eksempel Se alle artikler. La stå tom for å skjule lenka."), "innhold");
                changed = true;
            }
            if (!aktuelt.PropertyTypeExists("lenkeUrl"))
            {
                aktuelt.AddPropertyType(Prop("lenkeUrl", "Lenke-URL", _textStringDt), "innhold");
                changed = true;
            }
            if (changed) SaveContentType(aktuelt);
        }

        var laer = _contentTypeService.Get("forsideLaerAvAndre");
        if (laer != null)
        {
            bool changed = false;
            if (!laer.PropertyTypeExists("kort"))
            {
                laer.AddPropertyType(Prop("kort", "Kort", _blockListForsideEksempelKortDt, description: "Velg eksempler. La stå tom for å vise nyeste automatisk."), "innhold");
                changed = true;
            }
            if (!laer.PropertyTypeExists("kortTag"))
            {
                laer.AddPropertyType(Prop("kortTag", "Merkelapp på kortene", _textStringDt, description: "Tekst på merkelappen øverst på hvert eksempelkort. Standard: Eksempel"), "innhold");
                changed = true;
            }
            if (!laer.PropertyTypeExists("lenketekst"))
            {
                laer.AddPropertyType(Prop("lenketekst", "Lenketekst", _textStringDt, description: "Tekst på lenka nederst, for eksempel Se alle eksempler. La stå tom for å skjule lenka."), "innhold");
                changed = true;
            }
            if (!laer.PropertyTypeExists("lenkeUrl"))
            {
                laer.AddPropertyType(Prop("lenkeUrl", "Lenke-URL", _textStringDt), "innhold");
                changed = true;
            }
            if (changed) SaveContentType(laer);
        }

        var arr = _contentTypeService.Get("forsideArrangementer");
        if (arr != null)
        {
            bool changed = false;
            if (!arr.PropertyTypeExists("lenketekst"))
            {
                arr.AddPropertyType(Prop("lenketekst", "Lenketekst", _textStringDt, description: "Tekst på lenka nederst, for eksempel Se alle arrangementer. La stå tom for å skjule lenka."), "innhold");
                changed = true;
            }
            if (!arr.PropertyTypeExists("lenkeUrl"))
            {
                arr.AddPropertyType(Prop("lenkeUrl", "Lenke-URL", _textStringDt), "innhold");
                changed = true;
            }
            if (changed) SaveContentType(arr);
        }
    }

    // --- In-place migration of forside element types (relabel/retype/default texts) ---
    // AddPropertyType does not touch existing fields, so relabel/retype/description must be set
    // explicitly on an existing tt02/prod DB. The helpers return true on change.

    private static bool SetPropDescription(IContentType ct, string alias, string description)
    {
        var p = ct.PropertyTypes.FirstOrDefault(x => x.Alias == alias);
        if (p == null || p.Description == description) return false;
        p.Description = description;
        return true;
    }

    private static bool SetPropLabel(IContentType ct, string alias, string name)
    {
        var p = ct.PropertyTypes.FirstOrDefault(x => x.Alias == alias);
        if (p == null || p.Name == name) return false;
        p.Name = name;
        return true;
    }

    private static bool SetPropMandatory(IContentType ct, string alias, bool mandatory)
    {
        var p = ct.PropertyTypes.FirstOrDefault(x => x.Alias == alias);
        if (p == null || p.Mandatory == mandatory) return false;
        p.Mandatory = mandatory;
        return true;
    }

    private static bool RetypeProp(IContentType ct, string alias, IDataType dt)
    {
        var p = ct.PropertyTypes.FirstOrDefault(x => x.Alias == alias);
        if (p == null || p.DataTypeKey == dt.Key) return false;
        p.DataTypeId = dt.Id;
        p.DataTypeKey = dt.Key;
        p.PropertyEditorAlias = dt.EditorAlias;
        return true;
    }

    private static bool RemoveProp(IContentType ct, string alias)
    {
        if (!ct.PropertyTypes.Any(x => x.Alias == alias)) return false;
        ct.RemovePropertyType(alias);
        return true;
    }

    private void MigrateForsideModuler()
    {
        // Hero: overskrift -> rich text (can be emphasized), default texts on link fields.
        var hero = _contentTypeService.Get("forsideHero");
        if (hero != null)
        {
            bool changed = false;
            changed |= RetypeProp(hero, "overskrift", _richTextDtRestricted);
            changed |= SetPropDescription(hero, "overskrift", "Hovedteksten i hero-seksjonen. Bruk fet skrift for å fremheve ord.");
            changed |= SetPropDescription(hero, "lenketekst", "Standard: Hva er KI og hva kan du bruke det til?");
            changed |= SetPropDescription(hero, "lenkeUrl", "Standard: /veiledning/hva-er-ki");
            if (changed) SaveContentType(hero);
        }

        // Aktuelt: "Default" -> "Standard" + default URL.
        var aktuelt = _contentTypeService.Get("forsideAktuelt");
        if (aktuelt != null)
        {
            bool changed = false;
            changed |= SetPropDescription(aktuelt, "fremhevetArtikkel", "Artikkelen som vises stort øverst. La stå tom for å ikke vise en stor artikkel.");
            changed |= SetPropDescription(aktuelt, "kort", "Inntil tre artikler som vises som små kort under den store. La stå tom for å ikke vise kort.");
            changed |= SetPropDescription(aktuelt, "lenketekst", "Tekst på lenka nederst, for eksempel Se alle artikler. La stå tom for å skjule lenka.");
            changed |= SetPropDescription(aktuelt, "lenkeUrl", "Standard: /artikler");
            if (changed) SaveContentType(aktuelt);
        }

        // Arrangementer: fremhevet arrangement picker + default texts.
        var arr = _contentTypeService.Get("forsideArrangementer");
        if (arr != null)
        {
            bool changed = false;
            if (!arr.PropertyTypeExists("arrangement"))
            {
                arr.AddPropertyType(Prop("arrangement", "Fremhevet arrangement", _contentPickerDt, description: "Standard: neste kommende arrangement", sortOrder: 1), "innhold");
                changed = true;
            }
            changed |= SetPropDescription(arr, "lenketekst", "Tekst på lenka nederst, for eksempel Se alle arrangementer. La stå tom for å skjule lenka.");
            changed |= SetPropDescription(arr, "lenkeUrl", "Standard: /kalender");
            if (changed) SaveContentType(arr);
        }

        // Veiledning: veiledning picker, tittel -> "Lenketekst" (not mandatory), remove duplicate lenketekst.
        var veil = _contentTypeService.Get("forsideVeiledning");
        if (veil != null)
        {
            bool changed = false;
            if (!veil.PropertyTypeExists("veiledning"))
            {
                veil.AddPropertyType(Prop("veiledning", "Veiledning", _contentPickerDt, description: "Velg veiledningen kortet skal peke på. Gir standard tittel, ingress, bilde og lenke.", sortOrder: 0), "innhold");
                changed = true;
            }
            changed |= SetPropLabel(veil, "tittel", "Lenketekst");
            changed |= SetPropMandatory(veil, "tittel", false);
            changed |= SetPropDescription(veil, "tittel", "Standard: tittelen til valgt veiledning.");
            changed |= SetPropDescription(veil, "ingress", "Standard: ingressen til valgt veiledning.");
            changed |= SetPropDescription(veil, "lenkeUrl", "Standard: lenken til valgt veiledning (ellers /veiledning).");
            changed |= SetPropDescription(veil, "illustrasjon", "Standard: bildet til valgt veiledning.");
            changed |= RemoveProp(veil, "lenketekst");
            if (changed) SaveContentType(veil);
        }

        // Lær av andre: "Default" -> "Standard" + default URL.
        var laer = _contentTypeService.Get("forsideLaerAvAndre");
        if (laer != null)
        {
            bool changed = false;
            changed |= SetPropDescription(laer, "lenketekst", "Tekst på lenka nederst, for eksempel Se alle eksempler. La stå tom for å skjule lenka.");
            changed |= SetPropDescription(laer, "lenkeUrl", "Standard: /eksempler");
            if (changed) SaveContentType(laer);
        }

        // Kort: the ingress override mentions the default.
        var artKort = _contentTypeService.Get("forsideArtikkelKort");
        if (artKort != null && SetPropDescription(artKort, "ingress", "Standard: artikkelens egen ingress. Skriv her for å overstyre."))
            SaveContentType(artKort);
        var eksKort = _contentTypeService.Get("forsideEksempelKort");
        if (eksKort != null && SetPropDescription(eksKort, "ingress", "Standard: eksemplets egen ingress. Skriv her for å overstyre."))
            SaveContentType(eksKort);

        // Sandkasse: overskrift -> "Lenketekst", tekst -> plain text, remove duplicate lenketekst.
        var sand = _contentTypeService.Get("forsideSandkasse");
        if (sand != null)
        {
            bool changed = false;
            changed |= SetPropLabel(sand, "overskrift", "Lenketekst");
            changed |= SetPropDescription(sand, "overskrift", "Klikkbar overskrift på sandkasse-kortet.");
            changed |= RetypeProp(sand, "tekst", _textAreaDt);
            changed |= SetPropDescription(sand, "tekst", "Kort beskrivelse under overskriften.");
            changed |= SetPropDescription(sand, "lenkeUrl", "Standard: /sandkasse");
            changed |= RemoveProp(sand, "lenketekst");
            if (changed) SaveContentType(sand);
        }
    }

    // Slot 6 has no hardcoded default value in the frontend, unlike 1-5.
    // Empty = no entry.
    private const string Slot6Beskrivelse =
        "La stå tom for å skjule oppføringen. Både tekst og URL må fylles ut for at lenken skal vises.";

    // The footer links in display order.
    private static readonly (string alias, string label, int sort)[] FooterLenker =
    {
        ("footerLenke1Tekst", "Om KI Norge", 0),
        ("footerLenke1Url", "Om KI Norge (URL)", 1),
        ("footerLenke2Tekst", "Personvernerklæring", 2),
        ("footerLenke2Url", "Personvernerklæring (URL)", 3),
        ("footerLenke3Tekst", "Informasjonskapsler", 4),
        ("footerLenke3Url", "Informasjonskapsler (URL)", 5),
        ("footerLenke4Tekst", "Tilgjengelighet", 6),
        ("footerLenke4Url", "Tilgjengelighet (URL)", 7),
        ("footerLenke5Tekst", "Endre samtykke for informasjonskapsler", 8),
        ("footerLenke5Url", "Endre samtykke (URL)", 9),
        ("footerLenke6Tekst", "Ledige stillinger", 10),
        ("footerLenke6Url", "Ledige stillinger (URL)", 11),
    };

    private static bool MoveProp(IContentType ct, string alias, string groupAlias)
    {
        if (!ct.PropertyTypes.Any(x => x.Alias == alias)) return false;
        var target = ct.PropertyGroups.FirstOrDefault(g => g.Alias == groupAlias);
        if (target?.PropertyTypes?.Any(x => x.Alias == alias) == true) return false;
        ct.MovePropertyType(alias, groupAlias);
        return true;
    }

    private static bool SetPropSort(IContentType ct, string alias, int sort)
    {
        var p = ct.PropertyTypes.FirstOrDefault(x => x.Alias == alias);
        if (p == null || p.SortOrder == sort) return false;
        p.SortOrder = sort;
        return true;
    }

    // Footer is a tab with subsections: Beskrivelse / Kontakt / Lenker.
    private bool EnsureFooterGroups(IContentType ct)
    {
        bool changed = false;
        if (!ct.PropertyGroups.Any(g => g.Alias == "footer"))
        {
            ct.AddPropertyGroup("footer", "Footer");
            changed = true;
        }
        var footer = ct.PropertyGroups.First(g => g.Alias == "footer");
        if (footer.Type != PropertyGroupType.Tab) { footer.Type = PropertyGroupType.Tab; changed = true; }
        foreach (var (alias, name) in new[] { ("footer/beskrivelse", "Beskrivelse"), ("footer/kontakt", "Kontakt"), ("footer/lenker", "Lenker") })
        {
            if (!ct.PropertyGroups.Any(g => g.Alias == alias))
            {
                ct.AddPropertyGroup(alias, name);
                changed = true;
            }
        }
        return changed;
    }

    // Fresh DB: build the footer tab with subsections and fields directly.
    private void AddFooterFields(IContentType ct)
    {
        EnsureFooterGroups(ct);
        ct.AddPropertyType(Prop("footerBeskrivelse", "Beskrivelse", _textAreaDt, description: "Kort tekst under logoen i footeren."), "footer/beskrivelse");
        ct.AddPropertyType(Prop("footerEpost", "Kontakt e-post", _textStringDt, description: "E-postadressen som vises under \"Kontakt oss\"."), "footer/kontakt");
        foreach (var (alias, label, sort) in FooterLenker)
        {
            var desc = alias switch
            {
                "footerLenke5Url" => "La stå tom for å vise som knapp som åpner samtykke-banneret.",
                "footerLenke6Tekst" => Slot6Beskrivelse,
                _ => null,
            };
            ct.AddPropertyType(Prop(alias, label, _textStringDt, description: desc, sortOrder: sort), "footer/lenker");
        }
    }

    // Existing DB: migrate the flat footer group to a tab with subsections, remove unused fields,
    // add a separate email field, relabel + move links. Returns true on change.
    private bool MigrateFooter(IContentType ct)
    {
        bool changed = EnsureFooterGroups(ct);

        // Remove unused fields: merkenavn and SoMe URLs. (Lenke2 was previously the email hack,
        // but is now used for Informasjonskapsler, so it is no longer removed.)
        foreach (var alias in new[] { "footerTittel", "footerSosialInstagram", "footerSosialLinkedin", "footerSosialX" })
            changed |= RemoveProp(ct, alias);

        if (!ct.PropertyTypes.Any(p => p.Alias == "footerEpost"))
        {
            ct.AddPropertyType(Prop("footerEpost", "Kontakt e-post", _textStringDt, description: "E-postadressen som vises under \"Kontakt oss\"."), "footer/kontakt");
            changed = true;
        }
        else
        {
            changed |= MoveProp(ct, "footerEpost", "footer/kontakt");
        }

        changed |= SetPropDescription(ct, "footerBeskrivelse", "Kort tekst under logoen i footeren.");
        changed |= MoveProp(ct, "footerBeskrivelse", "footer/beskrivelse");

        foreach (var (alias, label, sort) in FooterLenker)
        {
            if (!ct.PropertyTypes.Any(p => p.Alias == alias))
            {
                ct.AddPropertyType(Prop(alias, label, _textStringDt, sortOrder: sort), "footer/lenker");
                changed = true;
                continue;
            }
            changed |= SetPropLabel(ct, alias, label);
            changed |= SetPropSort(ct, alias, sort);
            changed |= MoveProp(ct, alias, "footer/lenker");
        }
        changed |= SetPropDescription(ct, "footerLenke5Url", "La stå tom for å vise som knapp som åpner samtykke-banneret.");
        changed |= SetPropDescription(ct, "footerLenke6Tekst", Slot6Beskrivelse);

        return changed;
    }

    private IContentType CreateGlobaleInnstillinger()
    {
        var ct = new ContentType(_shortStringHelper, -1)
        {
            Alias = "globaleInnstillinger",
            Name = "Globale innstillinger",
            Description = "Globale tekster brukt på tvers av sidene (cookie-melding, feilsider). Ett node på rot.",
            Icon = "icon-settings",
            AllowedAsRoot = true,
        };

        ct.AddPropertyGroup("cookie", "Cookie-melding");
        ct.AddPropertyType(Prop("cookieTittel", "Tittel", _textStringDt, description: "Overskrift i cookie-banneret. Eks: 'Får vi samle informasjon om hvordan du bruker nettsiden?'"), "cookie");
        ct.AddPropertyType(Prop("cookieTekst", "Tekst", _richTextDt, description: "Hovedbeskrivelse i cookie-banneret. Vises under tittelen, over knappene."), "cookie");
        ct.AddPropertyType(Prop("cookieJaLabel", "Ja-knapp-tekst", _textStringDt, description: "Tekst på Ja-knappen. Klikker brukeren denne, lagrer vi informasjon for statistikk og analyse."), "cookie");
        ct.AddPropertyType(Prop("cookieNeiLabel", "Nei-knapp-tekst", _textStringDt, description: "Tekst på Nei-knappen. Klikker brukeren denne, lagres kun strengt nødvendig informasjon."), "cookie");
        ct.AddPropertyType(Prop("cookieSekundaerTekst", "Tekst under knappene", _richTextDt, description: "Lengre informasjonstekst under knappene (f.eks. om nødvendige cookies)."), "cookie");

        ct.AddPropertyGroup("feilsider", "Feilsider");
        ct.AddPropertyType(Prop("tittel404", "404 tittel", _textStringDt, description: "Vises som overskrift når en side ikke finnes."), "feilsider");
        ct.AddPropertyType(Prop("beskrivelse404", "404 beskrivelse", _textAreaDt, description: "Forklarende tekst på 404-siden."), "feilsider");
        ct.AddPropertyType(Prop("tittel503", "503 tittel", _textStringDt, description: "Vises som overskrift på vedlikeholdssiden."), "feilsider");
        ct.AddPropertyType(Prop("beskrivelse503", "503 beskrivelse", _textAreaDt, description: "Forklarende tekst på vedlikeholdssiden."), "feilsider");
        ct.AddPropertyType(Prop("vedlikeholdEpost", "Vedlikehold-e-post", _textStringDt, description: "Kontakt-e-post for hjelp under vedlikehold."), "feilsider");

        AddFooterFields(ct);

        SaveContentType(ct);
        return ct;
    }

    private void MigrateGlobaleInnstillinger()
    {
        var ct = _contentTypeService.Get("globaleInnstillinger");
        if (ct == null) return;

        bool changed = false;

        var legacyAliases = new[]
        {
            "kontaktTittel", "kontaktIngress",
            "kontaktTelefon", "kontaktTelefonLabel",
            "kontaktEpost", "kontaktEpostLabel",
            "cookieKnappLabel",
        };
        foreach (var alias in legacyAliases)
        {
            if (ct.PropertyTypes.Any(p => p.Alias == alias))
            {
                ct.RemovePropertyType(alias);
                changed = true;
            }
        }

        var kontaktGroup = ct.PropertyGroups.FirstOrDefault(g => g.Alias == "kontakt");
        if (kontaktGroup != null && kontaktGroup.PropertyTypes is { Count: 0 })
        {
            ct.PropertyGroups.Remove("kontakt");
            changed = true;
        }

        if (!ct.PropertyTypes.Any(p => p.Alias == "cookieTittel"))
        {
            ct.AddPropertyType(Prop("cookieTittel", "Tittel", _textStringDt, description: "Overskrift i cookie-banneret. Eks: 'Får vi samle informasjon om hvordan du bruker nettsiden?'"), "cookie");
            changed = true;
        }
        if (!ct.PropertyTypes.Any(p => p.Alias == "cookieJaLabel"))
        {
            ct.AddPropertyType(Prop("cookieJaLabel", "Ja-knapp-tekst", _textStringDt, description: "Tekst på Ja-knappen. Klikker brukeren denne, lagrer vi informasjon for statistikk og analyse."), "cookie");
            changed = true;
        }
        if (!ct.PropertyTypes.Any(p => p.Alias == "cookieNeiLabel"))
        {
            ct.AddPropertyType(Prop("cookieNeiLabel", "Nei-knapp-tekst", _textStringDt, description: "Tekst på Nei-knappen. Klikker brukeren denne, lagres kun strengt nødvendig informasjon."), "cookie");
            changed = true;
        }
        if (!ct.PropertyTypes.Any(p => p.Alias == "cookieSekundaerTekst"))
        {
            ct.AddPropertyType(Prop("cookieSekundaerTekst", "Tekst under knappene", _richTextDt, description: "Lengre informasjonstekst under knappene (f.eks. om nødvendige cookies)."), "cookie");
            changed = true;
        }

        // Footer: add it if it is missing entirely (older nodes), otherwise clean up/migrate the existing one.
        if (!ct.PropertyGroups.Any(g => g.Alias == "footer") && !ct.PropertyTypes.Any(p => p.Alias.StartsWith("footer")))
        {
            AddFooterFields(ct);
            changed = true;
        }
        else
        {
            changed |= MigrateFooter(ct);
        }

        if (ct.Description != "Globale tekster brukt på tvers av sidene (cookie-melding, footer, feilsider). Ett node på rot.")
        {
            ct.Description = "Globale tekster brukt på tvers av sidene (cookie-melding, footer, feilsider). Ett node på rot.";
            changed = true;
        }

        if (changed)
        {
            SaveContentType(ct);
            Console.WriteLine("ContentTypeComposer: Migrated globaleInnstillinger (removed kontakt-kort, expanded cookie fields)");
        }
    }

}
