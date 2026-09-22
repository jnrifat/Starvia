export type DeliveryPerformanceRecord = {
  order_id: string;
  completed_by_admin_id: string;
  completed_at: string;
};

export type DeliveryPerformanceOrder = {
  id: string;
  stars_quantity: number;
  payment_approved_at: string | null;
};

export type DeliveryPerformanceRating = {
  order_id: string;
  rating: number;
};

export type DeliveryPerformance = {
  completedOrders: number;
  starsDelivered: number;
  averageDeliveryMinutes: number | null;
  averageRating: number | null;
  ratingCount: number;
};

export function deliveryPerformanceByAdmin(
  records: DeliveryPerformanceRecord[],
  orders: DeliveryPerformanceOrder[],
  ratings: DeliveryPerformanceRating[],
) {
  const orderById = new Map(orders.map((order) => [order.id, order]));
  const ratingByOrder = new Map(ratings.map((rating) => [rating.order_id, Number(rating.rating)]));
  const raw = new Map<string, {
    completedOrders: number;
    starsDelivered: number;
    deliveryMinutes: number[];
    ratings: number[];
  }>();

  records.forEach((record) => {
    const order = orderById.get(record.order_id);
    if (!order) return;
    const current = raw.get(record.completed_by_admin_id) ?? {
      completedOrders: 0,
      starsDelivered: 0,
      deliveryMinutes: [],
      ratings: [],
    };
    current.completedOrders += 1;
    current.starsDelivered += Number(order.stars_quantity);

    if (order.payment_approved_at) {
      const minutes = (new Date(record.completed_at).getTime() - new Date(order.payment_approved_at).getTime()) / 60_000;
      if (Number.isFinite(minutes) && minutes >= 0 && minutes <= 24 * 60) current.deliveryMinutes.push(minutes);
    }
    const rating = ratingByOrder.get(record.order_id);
    if (rating && rating >= 1 && rating <= 5) current.ratings.push(rating);
    raw.set(record.completed_by_admin_id, current);
  });

  return new Map<string, DeliveryPerformance>([...raw.entries()].map(([adminId, data]) => [adminId, {
    completedOrders: data.completedOrders,
    starsDelivered: data.starsDelivered,
    averageDeliveryMinutes: data.deliveryMinutes.length
      ? data.deliveryMinutes.reduce((sum, value) => sum + value, 0) / data.deliveryMinutes.length
      : null,
    averageRating: data.ratings.length
      ? data.ratings.reduce((sum, value) => sum + value, 0) / data.ratings.length
      : null,
    ratingCount: data.ratings.length,
  }]));
}

export function emptyDeliveryPerformance(): DeliveryPerformance {
  return {
    completedOrders: 0,
    starsDelivered: 0,
    averageDeliveryMinutes: null,
    averageRating: null,
    ratingCount: 0,
  };
}

export function formatDeliveryMinutes(value: number | null) {
  if (value === null) return "No data";
  if (value < 1) return "Under 1 min";
  if (value < 60) return `${Math.round(value)} min`;
  const hours = Math.floor(value / 60);
  const minutes = Math.round(value % 60);
  return `${hours}h${minutes ? ` ${minutes}m` : ""}`;
}
