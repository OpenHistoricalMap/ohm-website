# frozen_string_literal: true

require "test_helper"

# OHM: events section in the element sidebar
class OhmEventsTest < ActionDispatch::IntegrationTest
  def test_events_section
    node = create(:node)
    create(:node_tag, :node => node, :k => "start_date", :v => "1850")
    create(:node_tag, :node => node, :k => "start_event", :v => "Founding of the town")

    fire = create_event(node, "Great Fire", "fire", "1889-06-06")
    flood = create_event(node, "Big Flood", "flood", "-0499")
    route = create(:relation)
    create(:relation_tag, :relation => route, :k => "type", :v => "route")
    create(:relation_member, :relation => route, :member => node)

    get node_path(node), :xhr => true
    assert_response :success

    assert_dom ".browse-events .browse-events-item", :count => 3 do |items|
      assert_match "Big Flood", items[0].text
      assert_match "Founding of the town", items[1].text
      assert_match "Great Fire", items[2].text
    end
    assert_dom ".browse-events .badge", "Fire"
    assert_dom ".browse-element-list a[href='#{relation_path(route)}']"
    assert_dom ".browse-element-list a[href='#{relation_path(fire)}']", :count => 0
    assert_dom ".browse-element-list a[href='#{relation_path(flood)}']", :count => 0
  end

  def test_no_events_section
    node = create(:node)

    get node_path(node), :xhr => true
    assert_response :success
    assert_dom ".browse-events", :count => 0
  end

  def test_edit_buttons_only_when_logged_in
    node = create(:node)
    fire = create_event(node, "Great Fire", "fire", "1889-06-06")

    get node_path(node), :xhr => true
    assert_dom ".browse-events [data-events-add]", :count => 0
    assert_dom ".browse-events [data-events-edit]", :count => 0
    assert_dom ".browse-events-modal", :count => 0

    session_for(create(:user))
    get node_path(node), :xhr => true
    assert_response :success
    assert_dom ".browse-events[data-element-type='node'][data-element-id='#{node.id}']"
    assert_dom ".browse-events [data-events-add]"
    assert_dom ".browse-events [data-events-edit='#{fire.id}']"
    assert_dom ".browse-events-modal [data-date-field='start_date'] select[data-part='month'] option", :count => 13
    assert_dom ".browse-events-date[data-date='1889-06-06']"
  end

  def test_empty_events_section_when_logged_in
    node = create(:node)

    session_for(create(:user))
    get node_path(node), :xhr => true
    assert_response :success
    assert_dom ".browse-events [data-events-add]"
    assert_dom ".browse-events-timeline", :count => 0
  end

  def test_event_form_limits_and_date_notes
    node = create(:node)

    session_for(create(:user))
    get node_path(node), :xhr => true
    assert_response :success
    # The API rejects tag values with more than 255 characters
    assert_dom ".browse-events-modal [data-field]", :count => 8
    assert_dom ".browse-events-modal [data-field][maxlength='255']", :count => 8
    # One place per date to show a saved value that is not a valid date
    assert_dom ".browse-events-modal [data-date-stored][hidden]", :count => 2
  end

  def test_no_events_section_on_old_version
    node = create(:node, :with_history)
    create_event(node, "Great Fire", "fire", "1889")

    get old_node_path(node, 1), :xhr => true
    assert_response :success
    assert_dom ".browse-events", :count => 0
  end

  private

  def create_event(member, name, kind, start_date)
    relation = create(:relation)
    { "type" => "event", "name" => name, "event" => kind, "start_date" => start_date }.each do |k, v|
      create(:relation_tag, :relation => relation, :k => k, :v => v)
    end
    create(:relation_member, :relation => relation, :member => member)
    relation
  end
end
