/*
 * OHM: events section of the element sidebar.
 * browse/_events.html.erb renders the list and the add/edit modal.
 * Loading, validation and upload of events come from the
 * @openhistoricalmap/events package, which has no UI of its own.
 */

(function () {
  const eventsText = (key, options) => OSM.i18n.t(`javascripts.events.${key}`, options);
  const loadPackage = () => import(OSM.MODULE_PATHS.ohm_events);
  const INPUTS = {
    changeset_comment: "[data-events-comment]",
    join_id: "[data-events-join-id]"
  };

  let eventsMap = null;
  let bound = false;
  let opening = false;
  let state = null;

  window.addOpenHistoricalMapEvents = function (map) {
    eventsMap = map;
    if (bound) return;
    bound = true;
    bindHandlers();
  };

  function bindHandlers() {
    // Move the time slider to the date of an event
    $(document).on("click", ".browse-events-date", function (e) {
      e.preventDefault();
      const date = OSM.Date.padDate(this.getAttribute("data-date"), "start");
      if (date && eventsMap?.timeslider) eventsMap.timeslider.setDate(date);
    });

    $(document).on("click", ".browse-events [data-events-add]", function () {
      openForm($(this).closest(".browse-events"), null);
    });

    $(document).on("click", ".browse-events [data-events-edit]", function () {
      openForm($(this).closest(".browse-events"), Number(this.getAttribute("data-events-edit")));
    });

    $(document).on("click", ".browse-events-modal [data-events-next]", () => {
      const { editor, eventId, $modal } = state;
      const values = formValues();
      goToUpload(() => {
        if (eventId) {
          editor.update(eventId, values);
        } else {
          editor.add(values, {
            startsObject: $modal.find("[data-events-object=start]").prop("checked"),
            endsObject: $modal.find("[data-events-object=end]").prop("checked")
          });
        }
      });
    });

    $(document).on("click", ".browse-events-modal [data-events-remove]", () => {
      goToUpload(() => state.editor.remove(state.eventId));
    });

    $(document).on("click", ".browse-events-modal [data-events-join]", joinById);

    $(document).on("keydown", ".browse-events-modal [data-events-join-id]", e => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      joinById();
    });

    // Drop the local change and go back to the fields
    $(document).on("click", ".browse-events-modal [data-events-back]", () => {
      state.editor.revertAll();
      state.pending = false;
      showErrors({});
      showStep("form");
    });

    $(document).on("click", ".browse-events-modal [data-events-upload]", uploadChanges);
  }

  async function openForm($section, eventId) {
    if (state || opening) return;
    opening = true;
    let pkg, editor;
    try {
      pkg = await loadPackage();
      editor = await pkg.EventsEditor.load({
        type: $section.attr("data-element-type"),
        id: Number($section.attr("data-element-id"))
      });
    } catch (error) {
      console.error("ohm-events", error);
      return;
    } finally {
      opening = false;
    }

    const $modal = $section.find(".browse-events-modal");
    state = { pkg, editor, eventId, $modal, pending: false };
    // Bootstrap modals must live in the body, not inside the sidebar
    document.body.append($modal[0]);
    fillForm();
    showStep("form");

    $modal.one("hidden.bs.modal", () => {
      // Closed without uploading: drop the local change
      if (state.pending) state.editor.revertAll();
      bootstrap.Modal.getInstance($modal[0])?.dispose();
      if ($section[0].isConnected) $section.append($modal);
      else $modal.remove();
      state = null;
    });
    bootstrap.Modal.getOrCreateInstance($modal[0]).show();
  }

  function fillForm() {
    const { pkg, editor, eventId, $modal } = state;
    const tags = eventId ? editor.get(eventId)?.tags ?? {} : {};

    $modal.find("[data-field]").each(function () {
      this.value = tags[this.getAttribute("data-field")] ?? "";
    });
    state.storedDates = {};
    $modal.find("[data-date-field]").each(function () {
      const key = this.getAttribute("data-date-field");
      const saved = pkg.dateParts(tags[key]);
      const parts = saved ?? { year: "", month: "", day: "", bce: false };
      // A saved value that is not a valid date does not fit in the fields: show it as text
      const stored = tags[key] && !saved ? tags[key] : "";
      state.storedDates[key] = stored;
      $(this).siblings("[data-date-stored]").text(stored ? eventsText("stored_date", { value: stored }) : "").prop("hidden", !stored);
      $(this).find("[data-part=year]").val(parts.year);
      $(this).find("[data-part=month]").val(parts.month);
      $(this).find("[data-part=day]").val(parts.day);
      $(this).find("[data-part=bce]").val(parts.bce ? "bce" : "");
    });
    $modal.find("[data-events-object]").prop("checked", false);
    $modal.find("[data-events-join-id], [data-events-comment]").val("");
    showErrors({});
    if (!eventId) loadNearby();
  }

  // Events of the features around, which this element can join
  function loadNearby() {
    const { editor, $modal } = state;
    const $list = $modal.find("[data-events-nearby]");
    const note = key => $("<span class='list-group-item text-body-secondary'>").text(eventsText(key));
    editor.nearbyEvents()
      .then(relations => {
        $list.empty().append(relations.length ? relations.map(relation =>
          $("<button type='button' class='list-group-item list-group-item-action'>")
            .append($("<span class='fw-semibold'>").text(relation.tags.name ?? `#${relation.id}`))
            .append($("<span class='text-body-secondary ms-2'>").text(relation.tags.start_date ?? ""))
            .on("click", () => goToUpload(() => editor.join(relation)))
        ) : note("no_nearby"));
      })
      // The package does not search around a feature that is too large
      .catch(error => $list.empty().append(note(error?.code === "too_large" ? "nearby_too_large" : "no_nearby")));
  }

  // Show one step ("form" or "upload"); parts with data-mode only show for "add" or "edit"
  function showStep(step) {
    const mode = state.eventId ? "edit" : "add";
    state.$modal.find("[data-step]").each(function () {
      this.hidden = this.getAttribute("data-step") !== step;
    });
    state.$modal.find("[data-mode]").each(function () {
      if (this.getAttribute("data-mode") !== mode) this.hidden = true;
      else if (!this.hasAttribute("data-step")) this.hidden = false;
    });
  }

  // errors: { field: code } from the package validation; uploadMessage: text for the upload step
  function showErrors(errors, uploadMessage = "") {
    const { $modal } = state;
    $modal.find(".is-invalid").removeClass("is-invalid");
    $modal.find("[data-error-for=upload]").text(uploadMessage).prop("hidden", !uploadMessage);
    $modal.find(".invalid-feedback[data-error-for]").each(function () {
      const key = this.getAttribute("data-error-for");
      const code = key === "wikidata" && errors[key] === "invalid" ? "invalid_wikidata" : errors[key];
      $(this).text(code ? eventsText(`errors.${code}`) : "").toggleClass("d-block", Boolean(code));
      if (code) $modal.find(INPUTS[key] ?? `[data-field='${key}'], [data-date-field='${key}'] [data-part=year]`).addClass("is-invalid");
    });
  }

  function formValues() {
    const { pkg, $modal } = state;
    const values = {};
    $modal.find("[data-field]").each(function () {
      values[this.getAttribute("data-field")] = this.value;
    });
    $modal.find("[data-date-field]").each(function () {
      const key = this.getAttribute("data-date-field");
      const date = pkg.formatDate({
        year: $(this).find("[data-part=year]").val(),
        month: $(this).find("[data-part=month]").val(),
        day: $(this).find("[data-part=day]").val(),
        bce: $(this).find("[data-part=bce]").val() === "bce"
      });
      // Empty fields keep a saved value that is not a valid date
      if (date === "" && state.storedDates[key]) return;
      // An invalid date is kept as text so the validation reports it
      values[key] = date ?? "invalid";
    });
    return values;
  }

  // Apply the change locally, then show the upload step
  function goToUpload(change) {
    const { pkg, editor, $modal } = state;
    showErrors({});
    try {
      change();
    } catch (error) {
      if (error instanceof pkg.ValidationError) {
        showErrors(error.errors);
        return;
      }
      throw error;
    }
    state.pending = true;

    const { create, modify, delete: remove } = editor.changes();
    const items = [["create", create], ["modify", modify], ["delete", remove]]
      .flatMap(([kind, list]) => list.map(element => {
        const isEvent = element.type === "relation" && element.tags?.type === "event";
        return $("<li>")
          .append($("<span class='text-body-secondary'>").text(`${eventsText(`change.${kind}`)} ${isEvent ? eventsText("change.event") : eventsText("change.object")} `))
          .append($("<span class='fw-semibold'>").text(element.tags?.name ?? ""));
      }));
    $modal.find("[data-events-changes-title]").text(eventsText("changes", { count: items.length }));
    $modal.find("[data-events-changes]").empty().append(items);
    $modal.find("[data-events-comment]").val(editor.defaultComment());
    showStep("upload");
    $modal.find("[data-events-comment]").trigger("focus");
  }

  async function joinById() {
    const { editor, $modal } = state;
    const id = String($modal.find("[data-events-join-id]").val()).replace(/\D/g, "");
    showErrors({});
    let relation;
    try {
      relation = await editor.loadEvent(id);
    } catch {
      showErrors({ join_id: "not_event" });
      return;
    }
    goToUpload(() => editor.join(relation));
  }

  async function uploadChanges() {
    const { pkg, editor, $modal } = state;
    const comment = String($modal.find("[data-events-comment]").val()).trim();
    showErrors({});
    if (!comment) {
      showErrors({ changeset_comment: "required" });
      return;
    }

    const $buttons = $modal.find("[data-events-upload], [data-events-back]").prop("disabled", true);
    const $spinner = $modal.find("[data-events-upload] .spinner-border").prop("hidden", false);
    try {
      await pkg.upload(editor, {
        authorization: OSM.oauth?.authorization,
        createdBy: "OHM website events",
        comment,
        reload: false
      });
      state.pending = false;
      bootstrap.Modal.getInstance($modal[0]).hide();
      // The sidebar is rendered again with the new events
      OSM.loadSidebarContent(location.pathname);
    } catch (error) {
      // Keep the change so the user can try again or go back
      showErrors({}, eventsText("errors.upload", { message: error.message }));
    } finally {
      $buttons.prop("disabled", false);
      $spinner.prop("hidden", true);
    }
  }
}());
