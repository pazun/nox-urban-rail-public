# Routing in the public preview

The planner uses station, segment, service and transfer records to build journey options. This preview does not include operator timetable feeds. The local bundled segment timings are estimates from track length or OpenStreetMap-derived durations, not live or official schedules. The application marks estimates. Actual delays, holidays and closures are not known. See `src/core/routing.ts` and `src/core/estimate.ts` for the implementation.
