// A task sent by link from inside the app is a mission board that belongs to
// an account: it shows in the sender's list, notifies them when it is done and
// goes away with the account. Boards made on the website keep requester_id
// null. done_notified_at limits the "done" push to one per board.
module.exports = {
  up: async (queryInterface, Sequelize) => {
    await queryInterface.sequelize.transaction(async transaction => {
      await queryInterface.addColumn(
        'mission_boards',
        'requester_id',
        {
          type: Sequelize.INTEGER,
          allowNull: true,
          references: { model: 'users', key: 'id' },
          onUpdate: 'CASCADE',
          onDelete: 'CASCADE',
        },
        { transaction }
      );
      for (const column of ['canceled_at', 'done_notified_at']) {
        await queryInterface.addColumn(
          'mission_boards',
          column,
          { type: Sequelize.DATE, allowNull: true },
          { transaction }
        );
      }
      await queryInterface.addIndex('mission_boards', ['requester_id'], { transaction });
    });
  },

  down: async queryInterface => {
    await queryInterface.sequelize.transaction(async transaction => {
      for (const column of ['done_notified_at', 'canceled_at', 'requester_id']) {
        await queryInterface.removeColumn('mission_boards', column, { transaction });
      }
    });
  },
};
