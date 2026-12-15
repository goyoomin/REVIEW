import "server-only";

export function buildAtomicResumePrependPipeline(newResume: Record<string, unknown>) {
  return [
    {
      $set: {
        resumes: {
          $concatArrays: [
            { $literal: [newResume] },
            {
              $cond: [
                { $isArray: "$resumes" },
                "$resumes",
                {
                  $cond: [
                    { $eq: [{ $type: "$resume" }, "object"] },
                    ["$resume"],
                    [],
                  ],
                },
              ],
            },
          ],
        },
      },
    },
    { $unset: "resume" },
  ];
}
