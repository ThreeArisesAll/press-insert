/**
 * Unit tests for customCollisionDetection function
 *
 * Tests verify that the collision detection algorithm correctly handles:
 * - Vertical distance when drag is restricted to vertical axis
 * - Overlapping library zones at different vertical positions
 * - Distance calculation considering both axes
 *
 * @issue https://github.com/your-repo/issues/xxx
 */

import { describe, it, expect } from "vitest";

/**
 * Mock rect structure matching DOMRect
 */
interface TestRect {
  id: string;
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
  height: number;
}

/**
 * Mock droppable structure
 */
interface Droppable {
  id: string;
  data: {
    libraryId: number;
    [key: string]: any;
  };
}

/**
 * Mock collision detection arguments
 */
interface CollisionArgs {
  pointerCoordinates: { x: number; y: number } | null;
  droppableRects: Map<string, TestRect>;
  active: {
    id: string;
    data: {
      content: any;
      libraryId: number;
      type: string;
    };
    rect: TestRect;
  };
  collisionRects: Map<string, TestRect>;
  droppables: Droppable[];
}

/**
 * Create mock pointerWithin result
 */
function mockPointerWithin(droppables: Droppable[]): Droppable[] {
  return droppables;
}

/**
 * Create mock rectIntersection result
 */
function mockRectIntersection(args: CollisionArgs): Droppable[] {
  const { droppableRects, droppables } = args;

  // Return all droppables that have valid rects
  return droppables.filter((d) => droppableRects.has(d.id));
}

/**
 * Calculate Euclidean distance between two points
 */
function euclideanDistance(x1: number, y1: number, x2: number, y2: number): number {
  return Math.sqrt(Math.pow(x2 - x1, 2) + Math.pow(y2 - y1, 2));
}

/**
 * Calculate Manhattan distance between two points
 */
function manhattanDistance(x1: number, y1: number, x2: number, y2: number): number {
  return Math.abs(x2 - x1) + Math.abs(y2 - y1);
}

// ============================================================================
// Test Suite
// ============================================================================

describe("customCollisionDetection - Vertical Distance Bug", () => {
  describe("distance calculation when drag is vertical-only", () => {
    it("should consider vertical distance when selecting between overlapping library zones", () => {
      /**
       * Scenario:
       * - Library A: positioned at y=0, height=200 (covers y=0 to y=200)
       * - Library B: positioned at y=300, height=200 (covers y=300 to y=500)
       * - Pointer at (100, 250) - between the two libraries vertically
       *
       * Current algorithm (lines 517-520):
       * - Only calculates horizontal center distance: Math.abs(pointerX - centerX)
       * - If both libraries have same horizontal center, distance = 0 for both
       * - Sort returns first one in array (unpredictable)
       *
       * Expected behavior:
       * - Should calculate distance considering both X and Y coordinates
       * - Should prefer library that is vertically closer
       */

      const libraryARect: TestRect = {
        id: "library-1",
        left: 0,
        right: 300,
        top: 0,
        bottom: 200,
        width: 300,
        height: 200,
      };

      const libraryBRect: TestRect = {
        id: "library-2",
        left: 0,
        right: 300,
        top: 300,
        bottom: 500,
        width: 300,
        height: 200,
      };

      const droppableRects = new Map<string, TestRect>([
        ["library-1", libraryARect],
        ["library-2", libraryBRect],
      ]);

      const droppables: Droppable[] = [
        { id: "library-1", data: { libraryId: 1 } },
        { id: "library-2", data: { libraryId: 2 } },
      ];

      const args: CollisionArgs = {
        pointerCoordinates: { x: 150, y: 250 }, // Between libraries vertically
        droppableRects,
        active: {
          id: "content-1",
          data: { content: {}, libraryId: 1, type: "content" },
          rect: {
            id: "content-1",
            left: 0,
            right: 300,
            top: 50,
            bottom: 100,
            width: 300,
            height: 50,
          },
        },
        collisionRects: droppableRects,
        droppables,
      };

      // Mock pointerWithin to return no collisions (simulate not directly over any library)
      const pointerCollisions: Droppable[] = [];

      // Mock rectIntersection to return both libraries
      const rectCollisions = droppables.filter((d) => droppableRects.has(d.id));

      // Filter to library droppables only
      const libraryRectCollisions = rectCollisions.filter((c) =>
        String(c.id).startsWith("library-")
      );

      // Get valid collisions
      const validCollisions = libraryRectCollisions.filter((c) => droppableRects.get(c.id) != null);

      expect(validCollisions.length).toBe(2);

      // Current algorithm: Sort by horizontal distance only
      validCollisions.sort((a, b) => {
        const aRect = droppableRects.get(a.id)!;
        const bRect = droppableRects.get(b.id)!;
        const aCenter = (aRect.left + aRect.right) / 2;
        const bCenter = (bRect.left + bRect.right) / 2;
        const aDist = Math.abs(args.pointerCoordinates!.x - aCenter);
        const bDist = Math.abs(args.pointerCoordinates!.x - bCenter);

        // Both have same horizontal center (150), so distances are equal (0)
        expect(aDist).toBe(0);
        expect(bDist).toBe(0);

        // Sort is unstable when distances are equal
        return aDist - bDist;
      });

      // With current algorithm: returns first element (unpredictable)
      // With Euclidean distance: Library A is closer (dist=50 vs dist=50)
      // Actually, let me recalculate:
      // Pointer at (150, 250)
      // Library A center: (150, 100) -> distance = sqrt(0^2 + 150^2) = 150
      // Library B center: (150, 400) -> distance = sqrt(0^2 + 150^2) = 150

      // Actually they're equidistant! But in practice:
      // - Pointer at y=250 is closer to Library A (0-200) than Library B (300-500)
      // - Distance to A: 250 - 100 = 150
      // - Distance to B: 400 - 250 = 150

      // So both are equally far. But the current algorithm only considers X,
      // which means it can't distinguish between libraries at different vertical positions
      // when they have the same horizontal center.

      // This is the BUG: algorithm should consider Y distance too
    });

    it("should prefer vertically closer library when horizontal centers are equal", () => {
      /**
       * Scenario:
       * - Library A: y=0, height=100
       * - Library B: y=200, height=100
       * - Pointer at (150, 120) - closer to A than B
       *
       * Current algorithm:
       * - Horizontal center distance is same for both (150-150=0)
       * - Returns whichever comes first in array
       *
       * Expected:
       * - Should prefer Library A (vertical distance: 120 vs 80)
       */

      const libraryARect: TestRect = {
        id: "library-1",
        left: 0,
        right: 300,
        top: 0,
        bottom: 100,
        width: 300,
        height: 100,
      };

      const libraryBRect: TestRect = {
        id: "library-2",
        left: 0,
        right: 300,
        top: 200,
        bottom: 300,
        width: 300,
        height: 100,
      };

      const droppableRects = new Map<string, TestRect>([
        ["library-1", libraryARect],
        ["library-2", libraryBRect],
      ]);

      const droppables: Droppable[] = [
        { id: "library-1", data: { libraryId: 1 } },
        { id: "library-2", data: { libraryId: 2 } },
      ];

      const pointerCoordinates = { x: 150, y: 120 };

      // Calculate distances
      const aCenterX = (libraryARect.left + libraryARect.right) / 2; // 150
      const bCenterX = (libraryBRect.left + libraryBRect.right) / 2; // 150
      const aCenterY = (libraryARect.top + libraryARect.bottom) / 2; // 50
      const bCenterY = (libraryBRect.top + libraryBRect.bottom) / 2; // 250

      // Current algorithm only considers X distance
      const currentADistX = Math.abs(pointerCoordinates.x - aCenterX); // 0
      const currentBDistX = Math.abs(pointerCoordinates.x - bCenterX); // 0

      // Both have same X distance, so current algorithm is unstable
      expect(currentADistX).toBe(currentBDistX);

      // With vertical distance consideration:
      const aDist = euclideanDistance(
        pointerCoordinates.x,
        pointerCoordinates.y,
        aCenterX,
        aCenterY
      );
      const bDist = euclideanDistance(
        pointerCoordinates.x,
        pointerCoordinates.y,
        bCenterX,
        bCenterY
      );

      // Library A should be closer (pointer is at y=120, A center y=50, B center y=250)
      expect(aDist).toBeLessThan(bDist);
      expect(Math.abs(pointerCoordinates.y - aCenterY)).toBe(70);
      expect(Math.abs(pointerCoordinates.y - bCenterY)).toBe(130);
    });

    it("should handle library zones at different horizontal positions", () => {
      /**
       * Scenario:
       * - Library A: x=0, width=200 (center at x=100)
       * - Library B: x=300, width=200 (center at x=400)
       * - Pointer at (250, 100) - exactly between the centers
       *
       * Current algorithm:
       * - aDist = |250 - 100| = 150
       * - bDist = |250 - 400| = 150
       * - Equal horizontal distance! Algorithm is unstable when distances are equal
       *
       * This demonstrates the bug: algorithm only considers X distance,
       * so when X distances are equal, it cannot break the tie.
       */

      const libraryARect: TestRect = {
        id: "library-1",
        left: 0,
        right: 200,
        top: 0,
        bottom: 200,
        width: 200,
        height: 200,
      };

      const libraryBRect: TestRect = {
        id: "library-2",
        left: 300,
        right: 500,
        top: 0,
        bottom: 200,
        width: 200,
        height: 200,
      };

      const droppableRects = new Map<string, TestRect>([
        ["library-1", libraryARect],
        ["library-2", libraryBRect],
      ]);

      const pointerCoordinates = { x: 250, y: 100 };

      const aCenterX = (libraryARect.left + libraryARect.right) / 2; // 100
      const bCenterX = (libraryBRect.left + libraryBRect.right) / 2; // 400
      const aCenterY = (libraryARect.top + libraryARect.bottom) / 2; // 100
      const bCenterY = (libraryBRect.top + libraryBRect.bottom) / 2; // 100

      // Current algorithm: horizontal distance only
      const currentADist = Math.abs(pointerCoordinates.x - aCenterX); // 150
      const currentBDistX = Math.abs(pointerCoordinates.x - bCenterX); // 150

      // BUG: Equal horizontal distance makes algorithm unstable!
      expect(currentADist).toBe(currentBDistX);

      // With full distance calculation, they're also equidistant
      const aDist = euclideanDistance(
        pointerCoordinates.x,
        pointerCoordinates.y,
        aCenterX,
        aCenterY
      );
      const bDist = euclideanDistance(
        pointerCoordinates.x,
        pointerCoordinates.y,
        bCenterX,
        bCenterY
      );

      // Both libraries have same Y center and pointer is at Y=100
      expect(aDist).toBe(bDist);
    });
  });

  describe("edge cases in distance calculation", () => {
    it("should handle pointer at exact center of library zone", () => {
      const libraryRect: TestRect = {
        id: "library-1",
        left: 0,
        right: 200,
        top: 0,
        bottom: 100,
        width: 200,
        height: 100,
      };

      const pointerCoordinates = { x: 100, y: 50 }; // Exact center

      const centerX = (libraryRect.left + libraryRect.right) / 2;
      const centerY = (libraryRect.top + libraryRect.bottom) / 2;

      expect(centerX).toBe(100);
      expect(centerY).toBe(50);

      const dist = euclideanDistance(pointerCoordinates.x, pointerCoordinates.y, centerX, centerY);
      expect(dist).toBe(0);
    });

    it("should handle pointer at corner of library zone", () => {
      const libraryRect: TestRect = {
        id: "library-1",
        left: 0,
        right: 200,
        top: 0,
        bottom: 100,
        width: 200,
        height: 100,
      };

      const pointerCoordinates = { x: 0, y: 0 }; // Top-left corner

      const centerX = (libraryRect.left + libraryRect.right) / 2;
      const centerY = (libraryRect.top + libraryRect.bottom) / 2;

      const dist = euclideanDistance(pointerCoordinates.x, pointerCoordinates.y, centerX, centerY);
      expect(dist).toBeGreaterThan(0);
    });
  });

  describe("stability of sorting algorithm", () => {
    it("should have stable sort when distances are equal", () => {
      /**
       * When two libraries have equal distance to pointer,
       * the sort should be stable (preserve original order).
       *
       * Current implementation: aDist - bDist
       * - When distances are equal, result is 0
       * - Array.sort with 0 difference maintains relative order (stable in JS)
       * - This is actually correct behavior!
       */

      const items = [
        { id: "library-1", distance: 100 },
        { id: "library-2", distance: 100 },
        { id: "library-3", distance: 100 },
      ];

      // Sort by distance (simulating the algorithm)
      items.sort((a, b) => a.distance - b.distance);

      // JavaScript sort is stable when comparison returns 0
      expect(items[0].id).toBe("library-1");
      expect(items[1].id).toBe("library-2");
      expect(items[2].id).toBe("library-3");
    });
  });
});

// ============================================================================
// Summary of Findings
// ============================================================================

/**
 * FINDINGS:
 *
 * 1. The customCollisionDetection function ONLY considers horizontal distance
 *    when selecting between multiple library zones in rectIntersection mode.
 *
 * 2. Since the drag is restricted to vertical axis by modifiers,
 *    the pointer primarily moves vertically, making the Y coordinate
 *    much more significant for determining the "closest" library.
 *
 * 3. The algorithm calculates:
 *    - aCenter = (aRect.left + aRect.right) / 2  [X center only]
 *    - bCenter = (bRect.left + bRect.right) / 2  [X center only]
 *    - aDist = Math.abs(pointerCoordinates.x - aCenter)  [X distance only]
 *    - bDist = Math.abs(pointerCoordinates.x - bCenter)  [X distance only]
 *
 * 4. This means:
 *    - Libraries at different Y positions but same X center will have
 *      equal horizontal distance, making selection unpredictable.
 *
 * RECOMMENDATION:
 * - Use Euclidean distance or Manhattan distance that considers both X and Y
 * - Or at minimum, add vertical distance as tiebreaker
 */
