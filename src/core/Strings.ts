/**
 * Strings - typed i18n hook for every user-facing string in the library.
 *
 * All UI components read their text from a resolved `Strings` object
 * (`messages`) rather than inlining literals. `createDataTable({ messages })`
 * accepts a `DeepPartial<Strings>` override; missing leaves fall back to the
 * English defaults exported below.
 *
 * Function-typed strings (templates) take runtime arguments directly, keeping
 * locale grammar (word order, pluralization) inside the consumer's
 * translation rather than baking a format-string DSL into the library.
 */

/**
 * Deep-partial helper for `messages` overrides. Every nested object becomes
 * optional; function-typed leaves are replaced wholesale (no partial
 * application) and keep their parameter types.
 *
 * The leaf test is `(...args: never[]) => unknown`, which every function
 * type is assignable to. Under `strictFunctionTypes` parameters compare
 * contravariantly, so a test against `(...args: unknown[]) => unknown`
 * matches no function with a typed parameter, such as
 * `(count: number) => string`, and would turn that leaf into `{}`.
 */
export type DeepPartial<T> = T extends (...args: never[]) => unknown
  ? T
  : T extends object
    ? { [K in keyof T]?: DeepPartial<T[K]> }
    : T;

/**
 * Typed shape of every user-facing string the library renders. Pass a
 * `messages: DeepPartial<Strings>` override to {@link createDataTable} to
 * localize button labels, placeholder text, ARIA announcements, and stats
 * templates; missing leaves fall back to the English values in
 * {@link defaultStrings}. Function-typed leaves take runtime arguments
 * directly so locale grammar stays inside the consumer's translation.
 */
export interface Strings {
  // =========================================
  // Common — shared across features
  // =========================================
  common: {
    close: string;
    cancel: string;
    apply: string;
    confirm: string;
    validate: string;
    validating: string;
    create: string;
    creating: string;
    update: string;
    updating: string;
    yes: string;
    no: string;
    showAll: string;
    deleteConfirm: string;
  };

  // =========================================
  // Filters — panels, fields, chips, SQL modal
  // =========================================
  filters: {
    panelTitle: string;
    /** Header text once a column has been selected: e.g. "Filter: price". */
    panelTitleForColumn: (column: string) => string;
    clearButton: string;
    clearAllButton: string;
    applyButton: string;

    /** Toolbar label on the filter bar itself. */
    activeFiltersLabel: string;
    /** "Expression" button label in the filter bar. */
    expressionFilterLabel: string;
    /** Tooltip/title on the expression button. */
    expressionFilterTooltip: string;
    /** "Presets" button label in the filter bar. */
    presetsButtonLabel: string;
    /** Tooltip/title on the presets button. */
    presetsButtonTooltip: string;

    /** aria-label for the "×" close on the filter panel. */
    closePanelLabel: string;

    nullToggle: {
      any: string;
      isNull: string;
      isNotNull: string;
    };

    /** Dropdown text for numeric/date filter modes. */
    numericOperators: {
      between: string;
      equals: string;
      notEquals: string;
      greaterThan: string;
      greaterThanOrEqual: string;
      lessThan: string;
      lessThanOrEqual: string;
    };
    dateOperators: {
      between: string;
      equals: string;
      before: string;
      onOrBefore: string;
      after: string;
      onOrAfter: string;
    };
    stringModes: {
      contains: string;
      startsWith: string;
      endsWith: string;
      regex: string;
      exact: string;
    };
    uuidModes: {
      contains: string;
      exact: string;
    };
    booleanOptions: {
      true: string;
      false: string;
      null: string;
    };

    placeholders: {
      min: string;
      max: string;
      value: string;
      stringFilter: string;
      uuidFilter: string;
      intervalFilter: string;
    };

    labels: {
      from: string;
      to: string;
    };

    /** aria-labels on the filter field controls. */
    ariaLabels: {
      nullFilter: (column: string) => string;
      filterMode: (column: string) => string;
      dateFilterMode: (column: string) => string;
      uuidFilterMode: (column: string) => string;
      minValue: (column: string) => string;
      maxValue: (column: string) => string;
      filterValue: (column: string) => string;
      startDate: (column: string) => string;
      endDate: (column: string) => string;
      fromTime: (column: string) => string;
      toTime: (column: string) => string;
      uuidValue: (column: string) => string;
      intervalFilter: (column: string) => string;
      removeFilter: (column: string) => string;
    };

    /** Inline regex/UUID validation messages. */
    validation: {
      regexTooLong: string;
      regexUnsupported: string;
      /** Followed by `: ` and DuckDB's reason, which is in English. */
      regexInvalid: string;
      uuidInvalid: string;
    };

    /** Strings used by `formatFilter()` for chip descriptions. */
    chipDescriptions: {
      anyValue: string;
      rangeSeparator: string;
      pointPrefix: string;
      inSet: (list: string, includeNull: boolean) => string;
      notInSet: (list: string, includeNull: boolean) => string;
      isNull: string;
      isNotNull: string;
      valueListMore: (rest: number) => string;
      patternModes: {
        contains: string;
        startsWith: string;
        endsWith: string;
        regex: string;
      };
      /** Column label shown on raw-sql chips. */
      sqlColumn: string;
      /** Column label shown on the annotated-rows chip (`actions.showAnnotatedRows`). */
      annotatedColumn: string;
      /** The annotated-rows chip's description when it keeps every severity. */
      anySeverity: string;
      /**
       * The annotated-rows chip's description when it keeps some severities:
       * their names (`annotations.severityNames`), most severe first.
       */
      severityList: (names: string[]) => string;
    };

    /** SQL (raw WHERE) filter modal. */
    sqlFilter: {
      createTitle: string;
      editTitle: string;
      closeLabel: string;
      labelFieldLabel: string;
      labelPlaceholder: string;
      labelHint: string;
      /** Label above the expression filter's SQL editor, and the editor's accessible name. */
      conditionLabel: string;
      /** Placeholder of the expression filter's SQL editor. */
      editorPlaceholder: string;
      validationResult: (matchCount: number) => string;
      removeButton: string;
      applyButton: string;
      updateButton: string;
      removeConfirmText: string;
    };
  };

  // =========================================
  // Filter presets
  // =========================================
  presets: {
    title: string;
    closeLabel: string;
    namePlaceholder: string;
    descriptionPlaceholder: string;
    saveButton: string;
    loadButton: string;
    deleteButton: string;
    exportButton: string;
    importButton: string;
    emptyState: string;
    deleteConfirmText: string;
    meta: (filterCount: number, dateStr: string) => string;
    importPartial: (imported: number, errors: number) => string;
    importSuccess: (count: number) => string;
    importEmpty: string;
    importFailed: string;
    /**
     * Said beneath the counts when presets that hold raw SQL were refused on
     * import, as the `presets: { allowRawSQL }` option is off.
     */
    importRawSQLRefused: (refused: number) => string;
    /** Said when a preset is saved under a name another one has. */
    duplicateName: (name: string) => string;
    /** Said of a preset in the list that holds a raw SQL filter. */
    holdsRawSQL: string;
  };

  // =========================================
  // Export dialog
  // =========================================
  export: {
    title: string;
    closeLabel: string;

    formatLabel: string;
    formats: {
      csv: string;
      json: string;
      parquet: string;
    };

    scopeLabel: string;
    scopes: {
      all: string;
      filtered: string;
      selected: string;
    };

    copyButton: string;
    downloadButton: string;
    cancelButton: string;
    copiedFeedback: string;
    exportFailedFallback: string;
    /** Why a download or a copy stopped: new data, or a changed derived column. */
    dataChanged: string;
    /** A copy failed: in the dialog when there is no better reason, and announced for `Ctrl/Cmd+C`. */
    copyFailedFallback: string;
    /** Label on the "include system columns (e.g. __rowid__)" checkbox. */
    includeSystemColumnsLabel: string;
    /** Label on the checkbox that adds the columns hidden in the grid. */
    includeHiddenColumnsLabel: string;

    csv: {
      delimiterLabel: string;
      delimiters: {
        comma: string;
        tab: string;
        semicolon: string;
        pipe: string;
      };
      headersLabel: string;
      nullValueLabel: string;
      nullValuePlaceholder: string;
    };

    json: {
      formatLabel: string;
      formats: {
        array: string;
        ndjson: string;
      };
      prettyLabel: string;
    };
  };

  // =========================================
  // Derived columns
  // =========================================
  derived: {
    /** Modal: "New Derived Column". */
    newColumnTitle: string;
    /** Default panel header before a column is selected. */
    editTitle: string;
    /** Panel header with column name — "Edit: my_col". */
    editTitleForColumn: (column: string) => string;
    closeLabel: string;
    closeEditLabel: string;

    nameLabel: string;
    namePlaceholder: string;
    nameRequired: string;
    nameDuplicate: (name: string) => string;
    /**
     * A new column name that spells `__rowid__` in any letter case: the
     * synthetic row id's name, which no other column may take.
     */
    nameReserved: (name: string) => string;

    typeLabel: string;
    expressionModeLabel: string;
    vectorModeLabel: string;

    /**
     * Label above the SQL editor in the add-column dialog and the column
     * edit panel, and the editor's accessible name.
     */
    expressionLabel: string;
    expressionRequired: string;
    /**
     * Placeholder of the SQL editor in the add-column dialog and the column
     * edit panel, and of `DefaultExpressionEditor`'s textarea.
     */
    expressionPlaceholder: string;
    /** Prefix shown before the comma-separated column-hint list (DefaultExpressionEditor). */
    availableColumnsLabel: string;
    typePreview: (type: string, originalType: string) => string;
    validationFailed: string;

    vectorTypeLabel: string;
    vectorValuesLabel: string;
    vectorPlaceholder: string;
    vectorInfo: (count: number, total: number) => string;
    vectorCountMismatch: (expected: number, got: number) => string;
    vectorInvalidBoolean: (lineNum: number, value: string) => string;
    vectorInvalidDate: (lineNum: number, value: string) => string;
    vectorInvalidTimestamp: (lineNum: number, value: string) => string;
    vectorInvalidTime: (lineNum: number, value: string) => string;
    vectorInvalidInterval: (lineNum: number) => string;
    vectorInvalidDecimal: (lineNum: number, value: string) => string;
    vectorInvalidUUID: (lineNum: number, value: string) => string;
    vectorInvalidInteger: (lineNum: number, value: string) => string;
    vectorInvalidFloat: (lineNum: number, value: string) => string;

    createButton: string;
    createFailed: string;
    updateButton: string;
    updateFailed: string;
    deleteButton: string;
    deleteFailed: (message: string) => string;

    /** "Column info" label shown on the edit panel for vector columns. */
    infoLabel: string;
    /** "Vector column (integer), 123 values" */
    vectorInfoText: (vectorType: string, count: number) => string;

    addButtonLabel: string;
  };

  // =========================================
  // Accessibility — ARIA labels, live-region text, keyboard nav
  // =========================================
  a11y: {
    /** Accessible name of the grid itself (`aria-label` on `.dt-grid`). */
    gridLabel: string;

    /** Live-region: "3 filters active, showing 1,234 of 5,678 rows". */
    filtersActive: (n: number, shown: number, total: number) => string;
    /** Live-region: "Showing all 5,678 rows". */
    noFilters: (total: number) => string;
    /** Live-region: "sorted by Price ascending, then Name descending". */
    sortedBy: (descriptions: string[]) => string;
    /** Word used inside `sortedBy` descriptions and header labels. */
    ascending: string;
    descending: string;

    /** Column-header aria-label fragments. */
    sortedSuffix: (direction: string) => string;
    sortedMultiSuffix: (direction: string, priority: number) => string;
    filteredSuffix: string;
    multiFilteredSuffix: (count: number) => string;

    /** Header drag handle. */
    dragHandleLabel: (column: string) => string;
    dragHandleTitle: string;

    /** Header sort button. */
    sortButtonLabel: (column: string) => string;
    sortAscendingTitle: string;
    sortDescendingTitle: string;
    sortRemoveTitle: string;

    /** Header pin button. */
    pinButtonLabel: (column: string) => string;
    unpinButtonLabel: (column: string) => string;
    pinColumnTitle: string;
    unpinColumnTitle: string;

    /** Header hide button. */
    hideButtonLabel: (column: string) => string;
    hideColumnTitle: string;
    cannotHideLastColumn: string;

    /** Header filter button. */
    filterButtonLabel: (column: string) => string;
    filterColumnTitle: string;

    /** Derived-column edit icon. */
    editDerivedColumnLabel: string;
    editDerivedColumnTitle: string;

    /** Hidden-columns gutter. */
    hiddenColumnsLabel: string;
    showColumn: (column: string) => string;

    /** Aria-label on the column-resize handle (`.dt-col-resize-handle`). */
    resizeHandleLabel: string;
    /** Placeholder text shown for not-yet-fetched rows during fast scroll. */
    loadingRowLabel: (rowNumber: number) => string;

    /**
     * Column layout mode (`Shift+F2` on a column header) — the keyboard
     * gesture for resize and reorder. The entry announcement is the only
     * place the key map is spoken aloud, so it doubles as the mode's
     * discoverability affordance; keep the key names in a translation.
     */
    columnLayoutModeEntered: (column: string) => string;
    /** Live-region: the column's new width after a resize step. */
    columnWidthAnnouncement: (column: string, px: number) => string;
    /** Live-region: resize step landed on the minimum width. */
    columnWidthAtMinimum: (column: string, px: number) => string;
    /** Live-region: resize step landed on the maximum width. */
    columnWidthAtMaximum: (column: string, px: number) => string;
    /** Live-region: the column's new 1-based position after a move. */
    columnMovedAnnouncement: (column: string, position: number, total: number) => string;
    /** Live-region: a move was refused because the column is pinned. */
    columnMoveBlockedPinned: (column: string) => string;
    /** Live-region: Escape restored the entry width and position. */
    columnLayoutCancelled: (column: string) => string;
    /** Live-region: Enter (or leaving the grid) committed the gesture. */
    columnLayoutCommitted: (column: string) => string;
  };

  // =========================================
  // Annotations — popover, navigation
  // =========================================
  annotations: {
    /** A severity's name, wherever one is shown or announced. */
    severityNames: {
      error: string;
      warning: string;
      info: string;
    };
    /** The popover that lists the annotations of a cell or a column header. */
    popover: {
      /** Title of the section listing the row's annotations. */
      rowTitle: string;
      /** Title of the section listing the column's annotations. */
      columnTitle: string;
      /** Title of the section listing the cell's own annotations. */
      cellTitle: string;
      /** A section lists five annotations at most; this line counts the rest. */
      moreEntries: (count: number) => string;
      /** Counts a section's annotations the severity filter hides, which it leaves out. */
      hiddenBySeverityFilter: (count: number) => string;
    };
    /**
     * What the live region says when `F8` / `Shift+F8` (`Alt+↓` / `Alt+↑`),
     * `actions.nextAnnotation` or `actions.previousAnnotation` move the
     * cursor to an annotation, or find none to move to.
     */
    navigation: {
      /**
       * Where the cursor landed: "Row 1,204 of 9,880,000, age: error, value
       * 200 exceeds maximum 150, and 2 more". `row` counts from 1 in the
       * view, of `total`; `place` is the cell's column (or `hiddenColumn`'s
       * words), `null` for the row's own annotations; `severity` (a
       * `severityNames` entry) and `message` are the first annotation's,
       * `null` when there is none; `more` counts the others there.
       */
      landed: (
        row: number,
        total: number,
        place: string | null,
        severity: string | null,
        message: string | null,
        more: number,
      ) => string;
      /** `landed`'s place for a column the table hides: "age (hidden)". */
      hiddenColumn: (column: string) => string;
      /** `landed`, after going round from the last annotation to the first. */
      wrappedToFirst: (landed: string) => string;
      /** `landed`, after going round from the first annotation to the last. */
      wrappedToLast: (landed: string) => string;
      /** Nothing further down, and the search does not go round. */
      noMoreBelow: string;
      /** Nothing further up, and the search does not go round. */
      noMoreAbove: string;
      /** No annotation of the severities sought in the rows the filters show. */
      noneShown: string;
    };
  };

  // =========================================
  // Statistics — column-header stats line
  // =========================================
  statistics: {
    rowWord: (count: number) => string;
    rowCount: (count: number) => string;
    filteredRowCount: (filtered: number, total: number) => string;
    nullCount: (count: number) => string;
    allNull: string;
    allValues: (value: string) => string;
    min: (value: string) => string;
    median: (value: string) => string;
    max: (value: string) => string;
    /**
     * The end of line 2 for a column holding values its chart leaves out,
     * having no place on its axis: a numeric column's `NaN`, `Infinity` and
     * `-Infinity`, and a date column's `infinity`, `-infinity` and dates a
     * JavaScript `Date` cannot hold. "30 non-finite".
     */
    nonFiniteCount: (count: number) => string;
    percentTrue: (pct: number) => string;
    allUnique: string;
    uniqueCount: (count: number) => string;
    uniquePercent: (count: number, pct: number) => string;
    /** " · " separator used between stats segments. */
    separator: string;
    /** Bold label prefix for a histogram bin/brush selection detail line. */
    binLabel: string;
    /** Bold label prefix for a single selected category detail line. */
    categoryLabel: string;
    /** Bold label prefix for a multi-category selection detail line. */
    selectedLabel: string;
    /** Display value for the null bin/segment in a selection detail line. */
    nullBinLabel: string;
    /**
     * Display value for the non-null segment of a nested column's summary
     * bar in a hover detail line, the counterpart of `nullBinLabel`.
     */
    nonNullCategory: string;
    /** Display value for the folded "Other" segment (count = folded distinct values). */
    otherCategory: (count: number) => string;
    /**
     * The label drawn inside the folded "Other" segment of a value-count
     * bar, where it fits; `otherCategory` is its hover text.
     */
    otherSegmentLabel: string;
    /** Display value for the all-unique segment (count = distinct values). */
    allUniqueCategory: (count: number) => string;
    /** Selection/hover size, e.g. "4,000 rows (40.0%)" — pct arrives pre-formatted. */
    selectionRowCount: (count: number, pct: string) => string;
    /** Rows of a hovered bin/segment passing all active filters, e.g. "300 match". */
    matchCount: (count: number) => string;
    /** Truncation suffix for a long multi-select value list (total = selected values). */
    valueListSuffix: (total: number) => string;
    /** Stats-slot line for a column whose chart's data failed to load. */
    chartFailed: string;
    /**
     * What a column-header chart draws for a column with no values and no
     * nulls, as an empty table has: "No data".
     */
    noData: string;
  };

  // =========================================
  // Values — nested and JSON columns
  // =========================================
  values: {
    /**
     * Spoken type of a LIST, given its element's spoken type: "list of
     * integer". A column header's accessible name ends with it ("tags, list
     * of integer"); the visible label stays DuckDB's notation (`[integer]`).
     */
    typeList: (element: string) => string;
    /** Spoken type of a fixed-size ARRAY: "array of 768 float". */
    typeArray: (element: string, size: number) => string;
    /** Spoken type of a STRUCT, by its number of fields: "struct with 3 fields". */
    typeStruct: (fieldCount: number) => string;
    /** Spoken type of a MAP, given its key's and value's: "map from varchar to integer". */
    typeMap: (key: string, value: string) => string;
    /** Spoken type of a UNION, by its number of members: "union of 2 types". */
    typeUnion: (memberCount: number) => string;
    /** Spoken name of the JSON type. */
    typeJson: string;
    /** Spoken name of the VARIANT type. */
    typeVariant: string;

    /**
     * Title of the value inspector, the panel that shows one nested or JSON
     * cell's whole value (F2, a double click, or the cell's inspect icon):
     * the column and `rowLabel`'s text, "tags · Row 1,235". It also
     * names the panel for assistive technology.
     */
    inspectorTitle: (column: string, rowLabel: string) => string;
    /**
     * The row a value inspector shows, by its 1-based position in the table
     * as sorted and filtered (the number a loading row shows): "Row 1,235".
     */
    rowLabel: (row: number) => string;
    /** Accessible name of the value inspector's tree: "Value of tags". */
    treeLabel: (column: string) => string;
    /** Elements of a list, an array or a JSON array, in the tree: "3 items". */
    itemCount: (count: number) => string;
    /** Entries of a map, in the tree: "600 entries". */
    entryCount: (count: number) => string;
    /** Fields of a struct, in the tree: "3 fields". */
    fieldCount: (count: number) => string;
    /** Keys of a JSON object, in the tree: "2 keys". */
    keyCount: (count: number) => string;
    /**
     * One bucket of a container too big to list at once, by the numbers of
     * its first and last child (1-based for DuckDB values, 0-based inside
     * JSON, the same number twice for a bucket of one): "[1 … 100]",
     * "[10001 … 10001]".
     */
    bucketLabel: (first: number, last: number) => string;
    /** After text the tree cut short, by the characters left out: "18,000 more characters". */
    moreCharacters: (count: number) => string;
    /** Value inspector status while the value loads, shown after 150 ms. */
    loading: string;
    /** Value inspector status when the value could not be read. */
    loadFailed: string;
    /** Button that reads the value again after it failed to load. */
    retry: string;
    /**
     * Value inspector status for a value too long to show whole, by the
     * characters shown and the value's length:
     * "Showing the first 2,097,152 of 3,000,000 characters".
     */
    truncatedNotice: (shownChars: number, totalChars: number) => string;
    /** Value inspector button that copies the whole value as JSON. */
    copyJson: string;
    /** Value inspector status after a copy (Copy JSON, or Ctrl/Cmd+C on a node). */
    copied: string;
    /** Value inspector status when the clipboard refused the copy. */
    copyFailed: string;
    /** Value inspector status when the value is too long to copy: over 8 MiB of JSON. */
    tooLargeToCopy: string;
    /** `aria-label` of the value inspector's × button. */
    closeLabel: string;

    /**
     * Value inspector button that adds the active node's value as a column
     * ("extract field → column"); also the `title` of the "+" a row shows
     * under the pointer.
     */
    addAsColumn: string;
    /** Value inspector button that adds a list's, an array's or a JSON array's length as a column. */
    addLengthAsColumn: string;
    /** Value inspector button that adds a map's number of entries as a column. */
    addSizeAsColumn: string;
    /** Value inspector button that adds which member a union holds as a column. */
    addTagAsColumn: string;
    /** Status while a column is being added (the value inspector, the extract panel's button). */
    adding: string;
    /** A column could not be added, with the reason (in English, from the action): "Could not add the column: …". */
    extractFailed: (error: string) => string;
    /** Live-region text once a column has been added: "Column point_x added". */
    columnAdded: (column: string) => string;

    /** `aria-label` of a nested or JSON column header's extract button: "Extract from point". */
    extractButtonLabel: (column: string) => string;
    /** `title` of the header's extract button. */
    extractButtonTitle: string;
    /** Title of the extract panel, which names it for assistive technology: "Extract from point". */
    extractTitle: (column: string) => string;
    /** `aria-label` of the extract panel's × button. */
    extractCloseLabel: string;
    /** Accessible name of the extract panel's tree of the column's type: "Parts of point". */
    extractTreeLabel: (column: string) => string;
    /** The extract panel's text when the column's type could not be read, so has no parts. */
    nothingToExtract: string;
    /** The tree's leaf for a list's or an array's number of elements. */
    lengthNode: string;
    /** The tree's leaf for a map's number of entries. */
    sizeNode: string;
    /** The tree's leaf for which member a union holds. */
    tagNode: string;
    /** The tree's node for a list's or an array's elements, read at a position. */
    elementNode: string;
    /** The tree's node for a map's values, read by key. */
    mapValueNode: string;
    /**
     * Label of the input for an element's 1-based position, by the list or
     * array it is in: "Position in people". A list inside a list is named
     * after the outer one's element: "Position in matrix › element".
     */
    positionLabel: (container: string) => string;
    /** The position input holds something other than a whole number from 1 up. */
    positionInvalid: string;
    /** Label of the input for a map value's key, by the map: "Key in attrs". */
    keyLabel: (container: string) => string;
    /** The key input is empty. */
    keyRequired: string;
    /** Label of the extract panel's JSON path input, for a part that is JSON or VARIANT. */
    jsonPathLabel: string;
    /** How to write a JSON path, under the input. */
    jsonPathHint: string;
    /** The JSON path does not parse, by the 1-based character where it goes wrong. */
    jsonPathInvalid: (character: number) => string;
    /** Label of the extract panel's "Read as" select, for a part that is JSON or VARIANT. */
    readAsLabel: string;
    /**
     * The "Read as" choices: a value inside JSON or VARIANT as text, a
     * number, a boolean or JSON, or the length of the array there.
     */
    readAs: {
      string: string;
      number: string;
      boolean: string;
      json: string;
      length: string;
    };
    /** Label of the extract panel's input for the new column's name. */
    columnNameLabel: string;
    /** Label of the extract panel's preview of the SQL expression the column reads. */
    expressionLabel: string;
    /** The extract panel's submit button. */
    addColumn: string;
    /**
     * Live-region text when a panel or dialog that loads on first use, such
     * as the value inspector or the preset panel, could not be downloaded.
     */
    panelLoadFailed: string;
  };

  // =========================================
  // Errors / warnings surfaced via events + console
  // =========================================
  errors: {
    stylesheetMissing: string;
    /**
     * Shown over the grid, and announced, when the query for its rows or for
     * their count failed. `reason` is DuckDB's, in English: "Could not load
     * the rows: Conversion Error: Could not convert string 'NY' to INT64".
     */
    rowsFailed: (reason: string) => string;
    /** Button beside `rowsFailed` that asks for the rows again. */
    retryRows: string;
  };
}

// =========================================
// Default English strings (verbatim match for current UI text)
// =========================================

/**
 * Default English strings for every user-facing label, placeholder, ARIA
 * announcement, and stats template. Pass `messages: DeepPartial<Strings>` to
 * {@link createDataTable} to override any subtree; missing keys fall back to
 * these defaults via {@link mergeStrings}. Messages are resolved once at
 * construction — recreate the table to switch locales at runtime.
 */
export const defaultStrings: Strings = {
  common: {
    close: 'Close',
    cancel: 'Cancel',
    apply: 'Apply',
    confirm: 'Confirm',
    validate: 'Validate',
    validating: 'Validating\u2026',
    create: 'Create',
    creating: 'Creating\u2026',
    update: 'Update',
    updating: 'Updating\u2026',
    yes: 'Yes',
    no: 'No',
    showAll: 'Show all',
    deleteConfirm: 'Are you sure?',
  },

  filters: {
    panelTitle: 'Filter',
    panelTitleForColumn: (column) => `Filter: ${column}`,
    clearButton: 'Clear',
    clearAllButton: 'Clear all',
    applyButton: 'Apply',

    activeFiltersLabel: 'Active filters',
    expressionFilterLabel: 'Expression',
    expressionFilterTooltip: 'Add expression filter (SQL WHERE condition)',
    presetsButtonLabel: 'Presets',
    presetsButtonTooltip: 'Manage filter presets',

    closePanelLabel: 'Close filter panel',

    nullToggle: {
      any: 'Any',
      isNull: 'Is null',
      isNotNull: 'Is not null',
    },

    numericOperators: {
      between: 'between',
      equals: '=',
      notEquals: '!=',
      greaterThan: '>',
      greaterThanOrEqual: '>=',
      lessThan: '<',
      lessThanOrEqual: '<=',
    },
    dateOperators: {
      between: 'between',
      equals: '=',
      before: 'before',
      onOrBefore: 'on or before',
      after: 'after',
      onOrAfter: 'on or after',
    },
    stringModes: {
      contains: 'contains',
      startsWith: 'starts with',
      endsWith: 'ends with',
      regex: 'regex',
      exact: 'exact match',
    },
    uuidModes: {
      contains: 'contains',
      exact: 'exact match',
    },
    booleanOptions: {
      true: 'True',
      false: 'False',
      null: 'Null',
    },

    placeholders: {
      min: 'min',
      max: 'max',
      value: 'value',
      stringFilter: 'Filter value...',
      uuidFilter: 'UUID value...',
      intervalFilter: 'Contains...',
    },

    labels: {
      from: 'From',
      to: 'To',
    },

    ariaLabels: {
      nullFilter: (column) => `Null filter for ${column}`,
      filterMode: (column) => `Filter mode for ${column}`,
      dateFilterMode: (column) => `Date filter mode for ${column}`,
      uuidFilterMode: (column) => `UUID filter mode for ${column}`,
      minValue: (column) => `Minimum value for ${column}`,
      maxValue: (column) => `Maximum value for ${column}`,
      filterValue: (column) => `Filter value for ${column}`,
      startDate: (column) => `Start date for ${column}`,
      endDate: (column) => `End date for ${column}`,
      fromTime: (column) => `From time for ${column}`,
      toTime: (column) => `To time for ${column}`,
      uuidValue: (column) => `UUID value for ${column}`,
      intervalFilter: (column) => `Interval filter for ${column}`,
      removeFilter: (column) => `Remove filter for ${column}`,
    },

    validation: {
      regexTooLong: 'Regular expression is too long (max 1000 characters)',
      regexUnsupported: 'Lookahead, lookbehind, and backreferences are not supported',
      regexInvalid: 'Invalid regular expression',
      uuidInvalid: 'Invalid UUID format',
    },

    chipDescriptions: {
      anyValue: 'any value',
      rangeSeparator: '\u2013',
      pointPrefix: '=',
      inSet: (list, includeNull) => `in {${list}}${includeNull ? ' or null' : ''}`,
      notInSet: (list, includeNull) => `not in {${list}}${includeNull ? ' or null' : ''}`,
      isNull: 'is null',
      isNotNull: 'is not null',
      valueListMore: (rest) => `+${rest} more`,
      patternModes: {
        contains: 'contains',
        startsWith: 'starts with',
        endsWith: 'ends with',
        regex: 'matches',
      },
      sqlColumn: 'SQL',
      annotatedColumn: 'Annotated rows',
      anySeverity: 'any severity',
      severityList: (names) => names.join(', '),
    },

    sqlFilter: {
      createTitle: 'New Expression Filter',
      editTitle: 'Edit Expression Filter',
      closeLabel: 'Close',
      labelFieldLabel: 'Label (optional)',
      labelPlaceholder: 'e.g., High-value orders',
      labelHint: 'Shown on the filter chip instead of the SQL text',
      conditionLabel: 'SQL WHERE condition',
      editorPlaceholder: "Enter WHERE condition, e.g. age > 18 AND status = 'active'",
      validationResult: (matchCount) => `${matchCount.toLocaleString()} rows match`,
      removeButton: 'Remove Filter',
      applyButton: 'Apply',
      updateButton: 'Update',
      removeConfirmText: 'Are you sure?',
    },
  },

  presets: {
    title: 'Filter Presets',
    closeLabel: 'Close presets panel',
    namePlaceholder: 'Preset name',
    descriptionPlaceholder: 'Description (optional)',
    saveButton: 'Save Current Filters',
    loadButton: 'Load',
    deleteButton: 'Delete',
    exportButton: 'Export All',
    importButton: 'Import',
    emptyState: 'No saved presets',
    deleteConfirmText: 'Delete?',
    meta: (filterCount, dateStr) =>
      `${filterCount} filter${filterCount !== 1 ? 's' : ''} \u00B7 ${dateStr}`,
    importPartial: (imported, errors) => `Imported ${imported}, ${errors} error(s)`,
    importSuccess: (count) => `Imported ${count} preset(s)`,
    importEmpty: 'No presets found in file',
    importFailed: 'Failed to read file',
    importRawSQLRefused: (refused) =>
      refused === 1
        ? 'Not imported: 1 preset that holds an SQL expression, which this app does not allow'
        : `Not imported: ${refused} presets that hold an SQL expression, which this app does not allow`,
    duplicateName: (name) => `A preset named "${name}" already exists`,
    holdsRawSQL: 'Holds an SQL expression',
  },

  export: {
    title: 'Export Data',
    closeLabel: 'Close export dialog',

    formatLabel: 'Format',
    formats: {
      csv: 'CSV',
      json: 'JSON',
      parquet: 'Parquet',
    },

    scopeLabel: 'Rows',
    scopes: {
      all: 'All rows',
      filtered: 'Filtered rows',
      selected: 'Selected rows',
    },

    copyButton: 'Copy to Clipboard',
    downloadButton: 'Download',
    cancelButton: 'Cancel',
    copiedFeedback: 'Copied!',
    exportFailedFallback: 'Export failed',
    dataChanged: 'The data changed while it was being exported. Export it again.',
    copyFailedFallback: 'Copy failed',
    includeSystemColumnsLabel: 'Include system columns (e.g. __rowid__)',
    includeHiddenColumnsLabel: 'Include hidden columns',

    csv: {
      delimiterLabel: 'Delimiter',
      delimiters: {
        comma: 'Comma (,)',
        tab: 'Tab',
        semicolon: 'Semicolon (;)',
        pipe: 'Pipe (|)',
      },
      headersLabel: 'Include headers',
      nullValueLabel: 'Null value',
      nullValuePlaceholder: '(empty)',
    },

    json: {
      formatLabel: 'Format',
      formats: {
        array: 'JSON Array',
        ndjson: 'NDJSON (one object per line)',
      },
      prettyLabel: 'Pretty-print',
    },
  },

  derived: {
    newColumnTitle: 'New Derived Column',
    editTitle: 'Edit',
    editTitleForColumn: (column) => `Edit: ${column}`,
    closeLabel: 'Close',
    closeEditLabel: 'Close edit panel',

    nameLabel: 'Column name',
    namePlaceholder: 'e.g. total_price',
    nameRequired: 'Name is required',
    nameDuplicate: (name) => `A column named "${name}" already exists`,
    nameReserved: (name) => `Column name "${name}" is reserved for the synthetic row id`,

    typeLabel: 'Column type',
    expressionModeLabel: 'SQL Expression',
    vectorModeLabel: 'Manually Enter Values',

    expressionLabel: 'SQL Expression',
    expressionRequired: 'Expression is required',
    expressionPlaceholder: 'Enter SQL expression, e.g. price * quantity',
    availableColumnsLabel: 'Available columns:',
    typePreview: (type, originalType) => `Type: ${type} (${originalType})`,
    validationFailed: 'Validation failed',

    vectorTypeLabel: 'Data type',
    vectorValuesLabel: 'Values (one per line)',
    vectorPlaceholder: 'Enter one value per line...',
    vectorInfo: (count, total) => `${count} / ${total} values entered`,
    vectorCountMismatch: (expected, got) => `Expected ${expected} values, got ${got}`,
    vectorInvalidBoolean: (lineNum, value) =>
      `Line ${lineNum}: "${value}" is not a valid boolean (use true/false/1/0)`,
    vectorInvalidDate: (lineNum, value) =>
      `Line ${lineNum}: "${value}" is not a valid date (use YYYY-MM-DD)`,
    vectorInvalidTimestamp: (lineNum, value) =>
      `Line ${lineNum}: "${value}" is not a valid timestamp (use YYYY-MM-DD HH:MM:SS)`,
    vectorInvalidTime: (lineNum, value) =>
      `Line ${lineNum}: "${value}" is not a valid time (use HH:MM:SS)`,
    vectorInvalidInterval: (lineNum) =>
      `Line ${lineNum}: interval cannot be empty (e.g. "1 day 2 hours")`,
    vectorInvalidDecimal: (lineNum, value) =>
      `Line ${lineNum}: "${value}" is not a valid decimal (use a numeric value)`,
    vectorInvalidUUID: (lineNum, value) =>
      `Line ${lineNum}: "${value}" is not a valid UUID (use xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx format)`,
    vectorInvalidInteger: (lineNum, value) =>
      `Line ${lineNum}: "${value}" is not a valid integer (use whole numbers only)`,
    vectorInvalidFloat: (lineNum, value) => `Line ${lineNum}: "${value}" is not a valid float`,

    createButton: 'Create',
    createFailed: 'Failed to create column',
    updateButton: 'Update',
    updateFailed: 'Update failed',
    deleteButton: 'Delete Column',
    deleteFailed: (message) => `Delete failed: ${message}`,

    infoLabel: 'Column info',
    vectorInfoText: (vectorType, count) => `Vector column (${vectorType}), ${count} values`,

    addButtonLabel: 'Add derived column',
  },

  a11y: {
    gridLabel: 'Data table',

    filtersActive: (n, shown, total) =>
      `${n} ${n === 1 ? 'filter' : 'filters'} active, showing ${shown.toLocaleString()} of ${total.toLocaleString()} rows`,
    noFilters: (total) => `Showing all ${total.toLocaleString()} rows`,
    sortedBy: (descriptions) => `sorted by ${descriptions.join(', then ')}`,
    ascending: 'ascending',
    descending: 'descending',

    sortedSuffix: (direction) => `sorted ${direction}`,
    sortedMultiSuffix: (direction, priority) => `sorted ${direction} (priority ${priority})`,
    filteredSuffix: 'filtered',
    multiFilteredSuffix: (count) => `${count} filters`,

    dragHandleLabel: (column) => `Drag to reorder ${column}`,
    dragHandleTitle: 'Reorder column (keyboard: Shift+F2 on the header)',

    sortButtonLabel: (column) => `Sort by ${column}`,
    sortAscendingTitle: 'Sort ascending',
    sortDescendingTitle: 'Sort descending',
    sortRemoveTitle: 'Remove sort',

    pinButtonLabel: (column) => `Pin ${column}`,
    unpinButtonLabel: (column) => `Unpin ${column}`,
    pinColumnTitle: 'Pin column',
    unpinColumnTitle: 'Unpin column',

    hideButtonLabel: (column) => `Hide ${column}`,
    hideColumnTitle: 'Hide column',
    cannotHideLastColumn: 'Cannot hide the last visible column',

    filterButtonLabel: (column) => `Filter ${column}`,
    filterColumnTitle: 'Filter column',

    editDerivedColumnLabel: 'Edit derived column',
    editDerivedColumnTitle: 'Edit derived column',

    hiddenColumnsLabel: 'Hidden columns',
    showColumn: (column) => `Show ${column}`,

    resizeHandleLabel: 'Resize column (keyboard: Shift+F2 on the header)',
    loadingRowLabel: (rowNumber) => `Loading row ${rowNumber}…`,

    columnLayoutModeEntered: (column) =>
      `${column}: column layout mode. Left and Right resize, Shift with Left and Right move the ` +
      `column, Home and End set minimum and maximum width, Backspace resets the width, ` +
      `Enter commits, Escape cancels.`,
    columnWidthAnnouncement: (column, px) => `${column} ${px} pixels wide`,
    columnWidthAtMinimum: (column, px) => `${column} ${px} pixels wide, minimum`,
    columnWidthAtMaximum: (column, px) => `${column} ${px} pixels wide, maximum`,
    columnMovedAnnouncement: (column, position, total) =>
      `${column} moved to column ${position} of ${total}`,
    columnMoveBlockedPinned: (column) => `${column} is pinned and cannot be moved`,
    columnLayoutCancelled: (column) => `${column} layout cancelled, width and position restored`,
    columnLayoutCommitted: (column) => `${column} layout committed`,
  },

  annotations: {
    severityNames: {
      error: 'error',
      warning: 'warning',
      info: 'info',
    },
    popover: {
      rowTitle: 'Row',
      columnTitle: 'Column',
      cellTitle: 'Cell',
      moreEntries: (count) => `+${count.toLocaleString()} more`,
      hiddenBySeverityFilter: (count) => `${count.toLocaleString()} hidden by the severity filter`,
    },
    navigation: {
      landed: (row, total, place, severity, message, more) =>
        `Row ${row.toLocaleString()} of ${total.toLocaleString()}` +
        (place ? `, ${place}` : '') +
        (severity ? `: ${severity}${message ? `, ${message}` : ''}` : '') +
        (more > 0 ? `, and ${more.toLocaleString()} more` : ''),
      hiddenColumn: (column) => `${column} (hidden)`,
      wrappedToFirst: (landed) => `Wrapped to the first annotation. ${landed}`,
      wrappedToLast: (landed) => `Wrapped to the last annotation. ${landed}`,
      noMoreBelow: 'No more annotations below',
      noMoreAbove: 'No more annotations above',
      noneShown: 'No annotations shown',
    },
  },

  statistics: {
    rowWord: (count) => (count === 1 ? 'row' : 'rows'),
    rowCount: (count) => `${count.toLocaleString()} ${count === 1 ? 'row' : 'rows'}`,
    filteredRowCount: (filtered, total) =>
      `${filtered.toLocaleString()} / ${total.toLocaleString()} ${total === 1 ? 'row' : 'rows'}`,
    nullCount: (count) => `${count.toLocaleString()} null`,
    allNull: 'all null',
    allValues: (value) => `all values: ${value}`,
    min: (value) => `min ${value}`,
    median: (value) => `med ${value}`,
    max: (value) => `max ${value}`,
    nonFiniteCount: (count) => `${count.toLocaleString()} non-finite`,
    percentTrue: (pct) => `${pct}% true`,
    allUnique: 'all unique',
    uniqueCount: (count) => `${count.toLocaleString()} unique`,
    uniquePercent: (count, pct) => `${count.toLocaleString()} unique (${pct}%)`,
    separator: ' \u00B7 ',
    binLabel: 'Bin:',
    categoryLabel: 'Category:',
    selectedLabel: 'Selected:',
    nullBinLabel: 'null',
    nonNullCategory: 'non-null',
    otherCategory: (count) => `Other (${count.toLocaleString()} values)`,
    otherSegmentLabel: 'Other',
    allUniqueCategory: (count) => `All unique (${count.toLocaleString()})`,
    selectionRowCount: (count, pct) =>
      `${count.toLocaleString()} ${count === 1 ? 'row' : 'rows'} (${pct})`,
    matchCount: (count) => `${count.toLocaleString()} match`,
    valueListSuffix: (total) => `, ... (${total.toLocaleString()} values)`,
    chartFailed: 'Failed to load',
    noData: 'No data',
  },

  values: {
    typeList: (element) => `list of ${element}`,
    typeArray: (element, size) => `array of ${size.toLocaleString()} ${element}`,
    typeStruct: (fieldCount) =>
      `struct with ${fieldCount.toLocaleString()} ${fieldCount === 1 ? 'field' : 'fields'}`,
    typeMap: (key, value) => `map from ${key} to ${value}`,
    typeUnion: (memberCount) =>
      `union of ${memberCount.toLocaleString()} ${memberCount === 1 ? 'type' : 'types'}`,
    typeJson: 'JSON',
    typeVariant: 'variant',

    inspectorTitle: (column, rowLabel) => `${column} · ${rowLabel}`,
    rowLabel: (row) => `Row ${row.toLocaleString()}`,
    treeLabel: (column) => `Value of ${column}`,
    itemCount: (count) => `${count.toLocaleString()} ${count === 1 ? 'item' : 'items'}`,
    entryCount: (count) => `${count.toLocaleString()} ${count === 1 ? 'entry' : 'entries'}`,
    fieldCount: (count) => `${count.toLocaleString()} ${count === 1 ? 'field' : 'fields'}`,
    keyCount: (count) => `${count.toLocaleString()} ${count === 1 ? 'key' : 'keys'}`,
    // Plain digits, as the positions of the children inside it show.
    bucketLabel: (first, last) => `[${first} … ${last}]`,
    moreCharacters: (count) =>
      `${count.toLocaleString()} more ${count === 1 ? 'character' : 'characters'}`,
    loading: 'Loading…',
    loadFailed: 'Could not load this value',
    retry: 'Retry',
    truncatedNotice: (shownChars, totalChars) =>
      `Showing the first ${shownChars.toLocaleString()} of ${totalChars.toLocaleString()} characters`,
    copyJson: 'Copy JSON',
    copied: 'Copied',
    copyFailed: 'Copy failed',
    tooLargeToCopy: 'Too large to copy',
    closeLabel: 'Close value inspector',

    addAsColumn: 'Add as column',
    addLengthAsColumn: 'Add length as column',
    addSizeAsColumn: 'Add size as column',
    addTagAsColumn: 'Add tag as column',
    adding: 'Adding…',
    extractFailed: (error) => `Could not add the column: ${error}`,
    columnAdded: (column) => `Column ${column} added`,

    extractButtonLabel: (column) => `Extract from ${column}`,
    extractButtonTitle: 'Extract a field as a column',
    extractTitle: (column) => `Extract from ${column}`,
    extractCloseLabel: 'Close extract panel',
    extractTreeLabel: (column) => `Parts of ${column}`,
    nothingToExtract: 'This column has no parts to extract',
    lengthNode: 'length',
    sizeNode: 'size',
    tagNode: 'tag',
    elementNode: 'element',
    mapValueNode: 'value',
    positionLabel: (container) => `Position in ${container}`,
    positionInvalid: 'Enter a whole number, 1 or more',
    keyLabel: (container) => `Key in ${container}`,
    keyRequired: 'Enter a key',
    jsonPathLabel: 'JSON path',
    jsonPathHint:
      'As $.a.b[0]: keys after dots, array indexes from 0. A key with a dot, a bracket or a quote goes in brackets: $["a.b"].',
    jsonPathInvalid: (character) => `Not a JSON path: check character ${character}`,
    readAsLabel: 'Read as',
    readAs: {
      string: 'Text',
      number: 'Number',
      boolean: 'Boolean',
      json: 'JSON',
      length: 'Array length',
    },
    columnNameLabel: 'Column name',
    expressionLabel: 'Expression',
    addColumn: 'Add column',
    panelLoadFailed: 'The panel could not be loaded. Reload the page to try again.',
  },

  errors: {
    stylesheetMissing:
      "[data-table] Stylesheet missing: add `import '@jeyabbalas/data-table/styles'` " +
      '(or link dist/data-table.css) before mounting. The table will render without theming.',
    rowsFailed: (reason) => `Could not load the rows: ${reason}`,
    retryRows: 'Retry',
  },
};

// =========================================
// Deep merge
// =========================================

/**
 * True if a value is a plain object (not an array, not a function, not null).
 * Functions are treated as leaves so overrides replace them wholesale.
 */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Deep-merge `overrides` into a copy of `base`. Missing keys inherit from
 * `base`; functions in `overrides` replace `base` functions wholesale; nested
 * objects recurse.
 *
 * Consumers typically pass `DeepPartial<Strings>` as overrides, but this
 * helper is type-erased internally because the recursion mirrors runtime
 * shape rather than the compile-time type.
 */
export function mergeStrings(base: Strings, overrides?: DeepPartial<Strings>): Strings {
  if (!overrides) return base;
  return mergeDeep(base as unknown as Record<string, unknown>, overrides) as unknown as Strings;
}

function mergeDeep(
  base: Record<string, unknown>,
  overrides: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  for (const key of Object.keys(overrides)) {
    const override = overrides[key];
    if (override === undefined) continue;
    const baseValue = base[key];
    if (isPlainObject(baseValue) && isPlainObject(override)) {
      out[key] = mergeDeep(baseValue, override);
    } else {
      out[key] = override;
    }
  }
  return out;
}
