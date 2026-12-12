// A task can point at a place: coordinates plus a short label typed by the
// requester. With location_required the assignee can only complete it while
// standing there (checked once, on confirm; the assignee's position is never
// stored).
module.exports = {
  up: async (queryInterface, Sequelize) => {
    await queryInterface.addColumn('tasks', 'location_lat', {
      type: Sequelize.DOUBLE,
      allowNull: true,
    });
    await queryInterface.addColumn('tasks', 'location_lng', {
      type: Sequelize.DOUBLE,
      allowNull: true,
    });
    await queryInterface.addColumn('tasks', 'location_label', {
      type: Sequelize.STRING(200),
      allowNull: true,
    });
    await queryInterface.addColumn('tasks', 'location_required', {
      type: Sequelize.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    });
  },

  down: async queryInterface => {
    await queryInterface.removeColumn('tasks', 'location_required');
    await queryInterface.removeColumn('tasks', 'location_label');
    await queryInterface.removeColumn('tasks', 'location_lng');
    await queryInterface.removeColumn('tasks', 'location_lat');
  },
};
