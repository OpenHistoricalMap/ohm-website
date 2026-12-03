# frozen_string_literal: true

# OHM: events of an element, from event relations (type=event) that
# contain it and from its own start_event / end_event tags.
module OhmEventsHelper
  EVENTS_WIKI_URL = "https://wiki.openstreetmap.org/wiki/OpenHistoricalMap/Tags/Events"

  def event_relation?(relation)
    relation.tags["type"] == "event"
  end

  # The events section is shown only for the current version
  def show_element_events?(element)
    [OldNode, OldWay, OldRelation].none? { |klass| element.is_a?(klass) }
  end

  # Containing relation members for the "Part of" list. Event relations
  # are left out when the events section already shows them.
  def part_of_relation_members(element)
    members = containing_relation_members_with_tags(element)
    return members unless show_element_events?(element)

    members.reject { |member| event_relation?(member.relation) }
  end

  # Object events and event relations in one list, sorted by date
  def element_events_timeline(element)
    items = %w[start end].filter_map do |kind|
      date = element.tags["#{kind}_date"]
      text = element.tags["#{kind}_event"]
      next if date.blank? && text.blank?

      { :source => :object, :kind => kind, :date => date, :text => text }
    end

    relations = containing_relation_members_with_tags(element).map(&:relation).select { |r| event_relation?(r) }.uniq(&:id)
    items += relations.map do |relation|
      { :source => :relation, :relation => relation, :date => relation.tags["start_date"], :end_date => relation.tags["end_date"] }
    end

    items.each_with_index.sort_by { |item, index| [event_date_sort_key(item[:date]), index] }.map(&:first)
  end

  def event_dates(date, end_date)
    return date || "?" if end_date.blank?

    t "date.formats.range", :start => date || "?", :end => end_date
  end

  private

  # Load the relations and their tags in one go to avoid N+1 queries
  def containing_relation_members_with_tags(element)
    members = element.containing_relation_members.uniq
    ActiveRecord::Associations::Preloader.new(:records => members, :associations => { :relation => :element_tags }).call unless members.empty?
    members
  end

  # "-0499-03" -> [0, -499, 3, 0]; missing or invalid dates go last
  def event_date_sort_key(value)
    match = value.to_s.match(/\A(-?)(\d{1,4})(?:-(\d{2}))?(?:-(\d{2}))?/)
    return [1, 0, 0, 0] unless match

    year = match[2].to_i
    year = -year if match[1] == "-"
    [0, year, match[3].to_i, match[4].to_i]
  end
end
