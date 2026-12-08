// Where the VR viewer stands for each venue: in the audience, looking at the
// stage (which faces +z; the DJ booth is around z = -20). Pure helpers.

const SPOTS = {
    arena: { x: 0, z: 14, yaw: 0 },
    basement: { x: 0, z: 3, yaw: 0 },
    berghain: { x: 0, z: 8, yaw: 0 },
    openair: { x: 0, z: 20, yaw: 0 },
    custom: { x: 0, z: 16, yaw: 0 },
};

/** {x, z, yaw} in world metres / radians; the floor is y = 0. */
export function vrStandPoint(preset) {
    return { ...(SPOTS[preset] || SPOTS.openair) };
}

/**
 * Offset for XRReferenceSpace.getOffsetReferenceSpace: it moves the origin,
 * so the viewer ends up at the spot when the transform is the inverse
 * (negative position, rotation by -yaw around y).
 */
export function xrOffsetTransform(spot) {
    const h = -(spot.yaw || 0) / 2;
    return {
        position: { x: -spot.x, y: 0, z: -spot.z, w: 1 },
        orientation: { x: 0, y: Math.sin(h), z: 0, w: Math.cos(h) },
    };
}
